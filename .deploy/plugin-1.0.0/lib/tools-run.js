/**
 * Исполнитель инструментов ИИ-редактора.
 *
 * Все операции ограничены корнем сборки: любой путь, который после
 * реального разрешения выходит наружу, отклоняется. Модуль не зависит от
 * DSH — его можно запускать обычным node в тестах.
 */
import path from 'node:path';
import { join } from 'node:path';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { openSync, closeSync, readFileSync, rmSync } from 'node:fs';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.cache', 'Cache', 'Code Cache', 'GPUCache', 'Crashpad', 'blob_storage']);

export class ToolError extends Error {
  constructor(message, code = 'TOOL_ERROR') {
    super(message);
    this.name = 'ToolError';
    this.code = code;
  }
}

const MAX_READ_LINES = 2000;
const MAX_RESULT_CHARS = 60_000;

function clampInt(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

export function resolveInside(root, relative) {
  const rootAbs = path.resolve(root);
  const rel = String(relative ?? '.').replace(/\\/g, '/');
  const target = path.resolve(rootAbs, rel);
  const prefix = rootAbs.endsWith(path.sep) ? rootAbs : rootAbs + path.sep;
  if (target !== rootAbs && !target.startsWith(prefix)) {
    throw new ToolError(`Путь вне сборки: ${relative}`, 'PATH_ESCAPE');
  }
  return target;
}

function relativeTo(root, absolute) {
  const rel = path.relative(path.resolve(root), absolute) || '.';
  return rel.split(path.sep).join('/');
}

async function listFiles(root, args) {
  const start = resolveInside(root, args?.path ?? '.');
  const depth = clampInt(args?.depth, 3, 1, 6);
  const limit = clampInt(args?.limit, 400, 1, 2000);
  const lines = [];
  let truncated = false;

  const walk = async (dir, level) => {
    if (lines.length >= limit) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      lines.push(`${relativeTo(root, dir)}/ [ошибка чтения: ${error.code || error.message}]`);
      return;
    }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (lines.length >= limit) {
        truncated = true;
        return;
      }
      if (entry.name.startsWith('.') && entry.name !== '.dshbuild.json') continue;
      const absolute = path.join(dir, entry.name);
      const rel = relativeTo(root, absolute);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) {
          lines.push(`${rel}/`);
          continue;
        }
        lines.push(`${rel}/`);
        if (level < depth) await walk(absolute, level + 1);
      } else if (entry.isFile()) {
        lines.push(rel);
      }
    }
  };

  await walk(start, 1);
  if (truncated) lines.push(`... (обрезано на ${limit} записях)`);
  return lines.join('\n') || '(пусто)';
}

async function readFile(root, args) {
  if (!args?.path) throw new ToolError('Не указан path', 'BAD_ARGUMENT');
  const absolute = resolveInside(root, args.path);
  const stat = await fs.stat(absolute).catch(() => null);
  if (!stat || !stat.isFile()) throw new ToolError(`Файл не найден: ${args.path}`, 'NOT_FOUND');
  if (stat.size > 8 * 1024 * 1024) throw new ToolError(`Файл больше 8 МБ: ${args.path}`, 'TOO_LARGE');
  const buffer = await fs.readFile(absolute);
  if (buffer.includes(0)) throw new ToolError(`Файл не текстовый: ${args.path}`, 'NOT_TEXT');
  const offset = clampInt(args?.offset, 1, 1, 5_000_000);
  const limit = clampInt(args?.limit, 400, 1, MAX_READ_LINES);
  const all = buffer.toString('utf8').split(/\r?\n/);
  const slice = all.slice(offset - 1, offset - 1 + limit);
  const head = `# ${args.path} (${all.length} строк, показаны ${offset}-${offset + slice.length - 1})`;
  const body = slice.map((line, index) => `${String(offset + index).padStart(5)}| ${line}`).join('\n');
  const text = `${head}\n${body}`;
  return text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n... (обрезано)` : text;
}

async function writeFile(root, args, beforeWrite) {
  if (!args?.path) throw new ToolError('Не указан path', 'BAD_ARGUMENT');
  if (typeof args?.content !== 'string') throw new ToolError('Не указан content', 'BAD_ARGUMENT');
  const absolute = resolveInside(root, args.path);
  if (typeof beforeWrite === 'function') await beforeWrite(absolute);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, args.content, 'utf8');
  return `Записан ${args.path}: ${Buffer.byteLength(args.content, 'utf8')} байт, ${args.content.split('\n').length} строк.`;
}

async function editFile(root, args, beforeWrite) {
  if (!args?.path) throw new ToolError('Не указан path', 'BAD_ARGUMENT');
  if (typeof args?.old_text !== 'string' || !args.old_text) throw new ToolError('Не указан old_text', 'BAD_ARGUMENT');
  const absolute = resolveInside(root, args.path);
  const original = await fs.readFile(absolute, 'utf8').catch(() => null);
  if (original === null) throw new ToolError(`Файл не найден: ${args.path}`, 'NOT_FOUND');
  const occurrences = original.split(args.old_text).length - 1;
  if (occurrences === 0) throw new ToolError(`Фрагмент не найден в ${args.path}`, 'NOT_FOUND');
  if (occurrences > 1 && args?.replace_all !== true) {
    throw new ToolError(`Фрагмент встречается ${occurrences} раз(а) в ${args.path}; уточни old_text или поставь replace_all`, 'AMBIGUOUS');
  }
  const updated = args?.replace_all === true ? original.split(args.old_text).join(args.new_text ?? '') : original.replace(args.old_text, args.new_text ?? '');
  if (typeof beforeWrite === 'function') await beforeWrite(absolute);
  await fs.writeFile(absolute, updated, 'utf8');
  return `Изменён ${args.path}: заменено ${args?.replace_all === true ? occurrences : 1} фрагмент(ов).`;
}

async function walkFiles(root, dir, filter, out) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      await walkFiles(root, absolute, filter, out);
    } else if (entry.isFile()) {
      if (filter && !filter(entry.name)) continue;
      out.push(absolute);
    }
  }
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function findText(root, args) {
  if (!args?.query) throw new ToolError('Не указан query', 'BAD_ARGUMENT');
  const start = resolveInside(root, args?.path ?? '.');
  const limit = clampInt(args?.limit, 80, 1, 400);
  let matcher;
  if (args?.regex === true) {
    try {
      matcher = new RegExp(args.query, 'i');
    } catch (error) {
      throw new ToolError(`Некорректное регулярное выражение: ${error.message}`, 'BAD_ARGUMENT');
    }
  } else {
    matcher = new RegExp(escapeRegExp(args.query), 'i');
  }
  const filter = typeof args?.glob === 'string' && args.glob ? (name) => {
    const pattern = new RegExp('^' + escapeRegExp(args.glob).replace(/\\\*/g, '.*').replace(/\\\?/g, '.') + '$', 'i');
    return pattern.test(name);
  } : null;
  const files = [];
  await walkFiles(root, start, filter, files);
  const results = [];
  for (const file of files) {
    if (results.length >= limit) break;
    let buffer;
    try {
      const stat = await fs.stat(file);
      if (stat.size > 4 * 1024 * 1024) continue;
      buffer = await fs.readFile(file);
    } catch {
      continue;
    }
    if (buffer.includes(0)) continue;
    const lines = buffer.toString('utf8').split(/\r?\n/);
    for (let index = 0; index < lines.length && results.length < limit; index += 1) {
      if (matcher.test(lines[index])) {
        results.push(`${relativeTo(root, file)}:${index + 1}: ${lines[index].trim().slice(0, 300)}`);
      }
    }
  }
  return results.length ? results.join('\n') : 'Совпадений нет.';
}

function runProcess(command, cwd, timeoutMs, signal) {
  return new Promise((resolve) => {
    const shell = process.platform === 'win32' ? 'powershell.exe' : '/bin/sh';
    const args = process.platform === 'win32' ? ['-NoProfile', '-NonInteractive', '-Command', command] : ['-c', command];
    // Вывод пишем в файл, а не в pipe: под Windows-песочницей анонимные каналы
    // запрещены (spawn EPERM), файловый дескриптор работает везде.
    const logFile = join(tmpdir(), `forge-cmd-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.log`);
    let fd = -1;
    try {
      fd = openSync(logFile, 'w');
    } catch {
      fd = -1;
    }
    let child;
    try {
      child = spawn(shell, args, {
        cwd,
        windowsHide: true,
        stdio: fd >= 0 ? ['ignore', fd, fd] : ['ignore', 'ignore', 'ignore'],
        env: { ...process.env, DSH_FORGE_CHILD: '1' },
      });
    } catch (error) {
      if (fd >= 0) { try { closeSync(fd); } catch { /* ignore */ } }
      resolve({ code: -1, stdout: '', stderr: error.message, timedOut: false });
      return;
    }
    let timedOut = false;
    const finish = (code, extra = '') => {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      let output = '';
      if (fd >= 0) {
        try { closeSync(fd); } catch { /* already closed */ }
        try { output = readFileSync(logFile, 'utf8'); } catch { output = ''; }
        try { rmSync(logFile, { force: true }); } catch { /* ignore */ }
      }
      resolve({ code, stdout: output + extra, stderr: '', timedOut });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch { /* ignore */ }
    }, timeoutMs);
    const onAbort = () => {
      try { child.kill(); } catch { /* ignore */ }
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    child.on('error', (error) => finish(-1, `\n${error.message}`));
    child.on('close', (code) => finish(code ?? -1));
  });
}

async function runCommand(root, args, signal) {
  if (!args?.command) throw new ToolError('Не указан command', 'BAD_ARGUMENT');
  const cwd = resolveInside(root, args?.cwd ?? '.');
  const timeoutMs = clampInt(args?.timeout_ms, 120_000, 1_000, 600_000);
  const result = await runProcess(String(args.command), cwd, timeoutMs, signal);
  const parts = [`exit code: ${result.code}${result.timedOut ? ' (таймаут)' : ''}`];
  const output = `${result.stdout || ''}${result.stderr || ''}`.trim();
  if (output) parts.push(`вывод:\n${output.slice(0, 40_000)}`);
  return parts.join('\n\n');
}

export async function runTool({ buildDir, name, args, signal, beforeWrite }) {
  const root = path.resolve(buildDir);
  switch (name) {
    case 'list_files': return listFiles(root, args ?? {});
    case 'read_file': return readFile(root, args ?? {});
    case 'write_file': return writeFile(root, args ?? {}, beforeWrite);
    case 'edit_file': return editFile(root, args ?? {}, beforeWrite);
    case 'find_text': return findText(root, args ?? {});
    case 'run_command': return runCommand(root, args ?? {}, signal);
    default: throw new ToolError(`Неизвестный инструмент: ${name}`, 'UNKNOWN_TOOL');
  }
}
