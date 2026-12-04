/**
 * ИИ-редактор сборки DSH Forge.
 *
 * Работает поверх сервиса `llm` самого DSH: ctx.get('llm').stream(...) отдаёт
 * чанки, мы собираем ответ, выполняем запрошенные инструменты в папке сборки
 * и возвращаемся к модели с результатами. Каждое событие отдаётся наружу
 * отдельным объектом, чтобы UI мог показывать живой ход работы.
 */
import path from 'node:path';
import { AGENT_TOOLS, buildSystemPrompt, buildUserPrompt } from './prompt.js';
import { runTool } from './tools-run.js';
import { createSnapshot, newSnapshotId, pruneSnapshots } from './snapshot.js';

const DEFAULT_PROVIDER = 'deepseek-official';
const DEFAULT_MODEL = 'deepseek-flash';
const MAX_STEPS = 24;

export class AgentError extends Error {
  constructor(message, code = 'AGENT_ERROR', details = undefined) {
    super(message);
    this.name = 'AgentError';
    this.code = code;
    this.details = details;
  }
}

export function resolveLlm(ctx) {
  const llm = ctx?.get?.('llm');
  if (!llm || typeof llm.stream !== 'function') {
    throw new AgentError(
      'Сервис llm недоступен в этой сборке. ИИ-редактор требует установленного провайдера моделей.',
      'LLM_UNAVAILABLE',
    );
  }
  return llm;
}

export function defaultRoute(config = {}) {
  const provider = config.provider || process.env.DSH_FORGE_PROVIDER || DEFAULT_PROVIDER;
  const model = config.model || process.env.DSH_FORGE_MODEL || DEFAULT_MODEL;
  return { provider, model };
}

export async function listRoutes(ctx) {
  const llm = resolveLlm(ctx);
  const providers = await llm.listProviders();
  const routes = [];
  for (const provider of providers) {
    let models = [];
    try {
      models = await llm.listModels(provider.id);
    } catch {
      models = [];
    }
    routes.push({
      provider: provider.id,
      name: provider.name || provider.id,
      models: models.map((model) => ({
        id: model.id,
        name: model.name || model.id,
        description: model.description || '',
        contextWindow: model.context?.contextWindow,
        reasoning: model.reasoning ? model.reasoning.efforts.map((effort) => effort.id) : [],
        defaultEffort: model.reasoning?.defaultEffort,
      })),
    });
  }
  return routes;
}

function normalizeHistory(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((message) => message && typeof message === 'object' && typeof message.text === 'string' && message.text.trim())
    .map((message) => ({
      role: message.role === 'assistant' ? 'assistant' : 'user',
      text: message.text.trim(),
      files: Array.isArray(message.files) ? message.files.filter((file) => typeof file === 'string').slice(0, 20) : [],
    }));
}

function userRequest(text) {
  return { role: 'user', content: [{ type: 'text', text }] };
}

function compactToolText(text) {
  const limit = 20_000;
  return text.length > limit ? `${text.slice(0, limit)}\n... (результат обрезан, ${text.length} символов всего)` : text;
}

function summarizeArgs(args) {
  if (!args || typeof args !== 'object') return '';
  const preferred = args.path || args.command || args.query || '';
  return typeof preferred === 'string' ? preferred.slice(0, 160) : '';
}

/**
 * Один полный диалог с моделью. Возвращает async-генератор событий.
 */
export async function* runChat(ctx, options) {
  const llm = resolveLlm(ctx);
  const {
    build = {},
    buildDir,
    messages = [],
    hint = 'custom',
    instruction = '',
    route = {},
    signal,
    maxSteps = MAX_STEPS,
    onChanged = null,
    autoSnapshot = true,
    snapshotLimit = 10,
    snapshotLabel = 'AI edit',
  } = options || {};

  const history = normalizeHistory(messages);
  const lastUser = history.filter((message) => message.role === 'user').pop();
  const request = buildUserPrompt({ hint, instruction: instruction || lastUser?.text || '' });
  if (!request.trim()) throw new AgentError('Пустая задача для ИИ-редактора', 'EMPTY_PROMPT');

  // Пустые provider/model из UI не должны перетирать маршрут по умолчанию:
  // undefined в GenerateOptions заставляет сервис llm угадывать провайдера.
  const routeGiven = Object.fromEntries(
    Object.entries(route || {}).filter(([, value]) => typeof value === 'string' && value.trim()),
  )
  const { provider, model } = { ...defaultRoute(), ...routeGiven };
  const conversation = [];
  for (const message of history.slice(0, -1)) {
    conversation.push(message.role === 'assistant'
      ? { role: 'assistant', source: { kind: 'model', provider, model }, content: [{ type: 'text', text: message.text }] }
      : userRequest(message.text));
  }
  conversation.push(userRequest(request));

  const staticFiles = build?.staticFiles || [];
  const system = buildSystemPrompt({ build, staticFiles });
  const changed = new Set();
  const usage = { inputTokens: 0, outputTokens: 0 };
  let finalText = '';

  // Снимок создаётся лениво — только когда модель реально пишет файл.
  // Так откат восстанавливает именно то, что изменил ИИ, и не копирует гигабайты.
  let snapshotId = null;
  let snapshotError = null;
  let snapshotAnnounced = false;
  const label = `${snapshotLabel}${instruction ? `: ${instruction.replace(/\s+/g, ' ').slice(0, 80)}` : ''}`;
  const captureBeforeWrite = async (absolutePath) => {
    if (autoSnapshot !== true || !buildDir) return;
    try {
      const root = path.resolve(buildDir);
      const rel = path.relative(root, path.resolve(absolutePath)).replace(/\\/g, '/');
      if (!rel || rel.startsWith('..')) return;
      if (!snapshotId) snapshotId = newSnapshotId('ai');
      await createSnapshot(buildDir, { id: snapshotId, label, paths: [rel] });
    } catch (error) {
      snapshotError = error.message;
    }
  };

  for (let step = 0; step < maxSteps; step += 1) {
    yield { type: 'step', index: step };
    const blocks = new Map();
    const callArgs = new Map();
    let stepText = '';
    let finishKind = 'stop';

    try {
      const stream = llm.stream({
        provider,
        model,
        system,
        messages: conversation,
        tools: AGENT_TOOLS,
        signal,
      });
      for await (const chunk of stream) {
        switch (chunk.type) {
          case 'text-delta':
            stepText += chunk.text;
            yield { type: 'text', text: chunk.text };
            break;
          case 'reasoning-delta':
            yield { type: 'reasoning', text: chunk.text };
            break;
          case 'tool-call-delta': {
            const previous = callArgs.get(chunk.index) || '';
            callArgs.set(chunk.index, previous + (chunk.argumentsDelta || ''));
            break;
          }
          case 'block-end':
            blocks.set(chunk.index, chunk.block);
            break;
          case 'usage':
            usage.inputTokens += chunk.usage?.inputTokens || 0;
            usage.outputTokens += chunk.usage?.outputTokens || 0;
            break;
          case 'finish':
            finishKind = chunk.reason?.kind || 'stop';
            if (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted') {
              throw new AgentError(
                chunk.reason?.failure?.message || 'Модель прервала ответ',
                chunk.reason?.kind === 'aborted' ? 'ABORTED' : 'PROVIDER_ERROR',
                chunk.reason?.failure,
              );
            }
            break;
          default:
            break;
        }
      }
    } catch (error) {
      if (error instanceof AgentError) throw error;
      throw new AgentError(error?.message || 'Ошибка вызова модели', error?.code || 'PROVIDER_ERROR', { cause: String(error?.stack || error) });
    }

    const ordered = [...blocks.entries()].sort((a, b) => a[0] - b[0]).map(([, block]) => block);
    const toolCalls = ordered.filter((block) => block?.type === 'tool-call');
    if (stepText.trim()) finalText = stepText.trim();

    conversation.push({
      role: 'assistant',
      source: { kind: 'model', provider, model },
      content: ordered.length ? ordered : [{ type: 'text', text: stepText || '(пустой ответ)' }],
    });

    if (!toolCalls.length) {
      if (snapshotId) await pruneSnapshots(buildDir, snapshotLimit).catch(() => {});
      yield {
        type: 'final',
        text: finalText,
        provider,
        model,
        steps: step + 1,
        changed: [...changed],
        usage,
        finish: finishKind,
        snapshotId,
        snapshotError,
      };
      return;
    }

    for (const call of toolCalls) {
      let args = {};
      try {
        args = call.arguments ? JSON.parse(call.arguments) : (callArgs.get(call.id) ? JSON.parse(callArgs.get(call.id)) : {});
      } catch (error) {
        args = { __raw: call.arguments };
        yield { type: 'tool-result', id: call.id, name: call.name, ok: false, text: `Аргументы не разобраны: ${error.message}`, summary: '' };
      }
      yield { type: 'tool-start', id: call.id, name: call.name, summary: summarizeArgs(args) };

      let ok = true;
      let text;
      try {
        text = await runTool({ buildDir, name: call.name, args, signal, beforeWrite: captureBeforeWrite });
      } catch (error) {
        ok = false;
        text = `Ошибка инструмента ${call.name}: ${error.message}`;
      }

      if (ok && (call.name === 'write_file' || call.name === 'edit_file') && typeof args?.path === 'string') {
        changed.add(args.path);
        if (typeof onChanged === 'function') {
          try {
            await onChanged(args.path, call.name);
          } catch {
            /* журнал изменений не должен ломать диалог */
          }
        }
      }

      yield { type: 'tool-result', id: call.id, name: call.name, ok, text: compactToolText(text), summary: summarizeArgs(args) };
      conversation.push({
        role: 'tool',
        source: { kind: 'tool', callId: call.id },
        toolCallId: call.id,
        isError: !ok,
        content: [{ type: 'text', text: compactToolText(text) }],
      });
    }

    if (snapshotId && !snapshotAnnounced) {
      snapshotAnnounced = true;
      yield { type: 'snapshot', id: snapshotId, label };
    }
  }

  yield {
    type: 'final',
    text: finalText || `Достигнут лимит шагов (${maxSteps}). Попросите продолжить, если работа не закончена.`,
    provider,
    model,
    steps: maxSteps,
    changed: [...changed],
    usage,
    finish: 'step-limit',
    snapshotId,
  };
}
