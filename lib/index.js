/**
 * DSH Forge — хост-плагин.
 *
 * Отдаёт HTTP-мост (панель UI), управляет библиотекой сборок и запускает
 * ИИ-редактор поверх сервиса `llm`. Вся файловая работа лежит в ./builds.js,
 * ./registry.js, ./catalog.js и ./agent.js; здесь только склейка и маршруты.
 *
 * Плагин не регистрирует собственный веб-сервер: он добавляет маршруты в
 * webServer самого DSH, поэтому работает и в Desktop, и в `dsh web`.
 */
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { copyFile, mkdir, readFile, stat } from 'node:fs/promises'

import { Registry, DEFAULT_SETTINGS } from './registry.js'
import { Builds } from './builds.js'
import { Jobs } from './jobs.js'
import { resolveInside } from './tools-run.js'
import { writeTextAtomic, toPosix } from './fsutil.js'
import { runChat, listRoutes, AgentError, defaultRoute } from './agent.js'
import { scanInstallation, describeInstallation } from './catalog.js'
import { AGENT_TOOLS, buildSystemPrompt, BUILD_HINTS } from './prompt.js'
import { createSnapshot, listSnapshots, restoreSnapshotSafe } from './snapshot.js'

/**
 * Плоское описание параметров → настоящая JSON Schema.
 * Модель получает именно `parameters`, поэтому это должен быть объект схемы,
 * а не карта свойств (иначе провайдер отвечает 400 «not of type string»).
 */
function toolSchema(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false }
}

const NS = 'forge'
const PREFIX = `/api/${NS}`
const MAX_BODY = 4 * 1024 * 1024

function writeJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw new Error('тело запроса больше 4 МБ')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new Error('некорректный JSON в теле запроса')
  }
}

function isLocalRequest(req) {
  const address = req.socket?.remoteAddress || ''
  if (address === '::1' || address === '127.0.0.1' || address === '::ffff:127.0.0.1') return true
  const host = String(req.headers?.host || '').toLowerCase()
  return host.startsWith('127.0.0.1') || host.startsWith('localhost') || host.startsWith('[::1]')
}

function dshHome() {
  const fromEnv = process.env.DSH_HOME
  if (fromEnv && fromEnv.trim()) return fromEnv.trim()
  return join(homedir(), '.dsh')
}

function describeError(error) {
  return {
    ok: false,
    code: error?.code || 'EFORGE',
    message: error?.message || String(error),
    stack: String(error?.stack || '').split('\n').slice(0, 8),
  }
}

export function apply(ctx, config = {}) {
  const logger = ctx.get?.('logger') || console
  let registry = null
  let builds = null
  let jobs = null
  let settings = { ...DEFAULT_SETTINGS, ...config }
  let stateReady = false
  const chatJobs = new Map()
  let chatCounter = 0

  const root = () => settings.buildsRoot || join(dshHome(), 'forge')

  async function ensureState() {
    if (stateReady) return
    registry = new Registry(root())
    await registry.init()
    const persisted = registry.settings || {}
    const merged = { ...DEFAULT_SETTINGS, ...config }
    for (const [key, value] of Object.entries(persisted)) {
      if (value === '' || value === null || value === undefined) continue
      merged[key] = value
    }
    if (!merged.buildsRoot) merged.buildsRoot = root()
    // Builds принимает seed-профиль как join(dshHome, ...), поэтому dshHome
    // обязан быть в настройках, а не только в замыкании apply().
    merged.dshHome = dshHome()
    settings = merged
    jobs = new Jobs({ maxParallelJobs: settings.maxParallelJobs, onEvent: (type, snapshot) => broadcastJob(type, snapshot) })
    builds = new Builds({ registry, jobs, logger, config: settings })
    stateReady = true
  }

  const jobListeners = new Set()
  function broadcastJob(type, snapshot) {
    for (const listener of jobListeners) {
      try { listener({ type: `job.${type}`, job: snapshot }) } catch { /* listeners are optional */ }
    }
  }

  async function statePayload() {
    await ensureState()
    // The source summary is best-effort: a missing installation or an
    // unsupported platform must not turn /state into an error.
    let source = null
    try {
      source = await builds.sourceSummary()
    } catch (error) {
      source = { ok: false, error: describeError(error).message }
    }
    return {
      ok: true,
      settings,
      source,
      builds: registry.list({ includeRemoved: false }).map((build) => ({
        ...build,
        running: Boolean(builds?.launched?.has?.(build.id)),
        launchLog: builds?.launched?.get?.(build.id)?.logPath || null,
      })),
      removed: registry.list({ includeRemoved: true }).filter((build) => build.status === 'removed'),
      events: (registry.state.events || []).slice(-80),
      jobs: jobs.list(),
      supported: process.platform === 'win32',
      platform: process.platform,
      routes: defaultRoute(),
      hints: Object.keys(BUILD_HINTS),
      paths: {
        dshHome: dshHome(),
        buildsRoot: root(),
        exports: builds.exportsDir,
      },
    }
  }

  const handlers = {
    async state() {
      return statePayload()
    },
    async settingsSave(body) {
      await ensureState()
      const allowed = ['buildsRoot', 'installPath', 'seedProfilePath', 'copyFramework', 'copyRuntime', 'seedProfile', 'credentialSharing', 'keepBackups', 'maxParallelJobs', 'defaultPort', 'launchArgs', 'autoSnapshot', 'exportDir']
      const patch = {}
      for (const key of allowed) {
        if (body && Object.prototype.hasOwnProperty.call(body, key)) patch[key] = body[key]
      }
      if (patch.maxParallelJobs) jobs.setLimit(Number(patch.maxParallelJobs) || 1)
      const merged = await registry.updateSettings(patch)
      settings = { ...settings, ...merged }
      if (builds) builds.config = settings
      return { ok: true, settings }
    },
    async source(body) {
      await ensureState()
      return { ok: true, source: await builds.sourceSummary() }
    },
    async create(body) {
      await ensureState()
      const result = await builds.create(body || {})
      return { ok: true, build: result }
    },
    async duplicate(body) {
      await ensureState()
      const result = await builds.duplicate(body?.id, body || {})
      return { ok: true, build: result }
    },
    async action(body) {
      await ensureState()
      const id = String(body?.id || '')
      const action = String(body?.action || '')
      const payload = body?.payload || {}
      // Импорт адресуется файлу, а не существующей сборке: id для него не нужен.
      if (action === 'import') {
        if (!payload.file) throw Object.assign(new Error('Не указан файл .dshbuild'), { code: 'EBADREQ' })
        return { ok: true, build: await builds.importBuild(payload.file, payload) }
      }
      if (!id) throw Object.assign(new Error('Не указан id сборки'), { code: 'EBADREQ' })
      const build = registry.require(id)
      switch (action) {
        case 'launch':
          return { ok: true, launch: await builds.launch(id, payload.args || []) }
        case 'stop':
          return { ok: true, stopped: await builds.stop(id) }
        case 'open':
          return { ok: true, opened: await builds.openFolder(id) }
        case 'integrity':
          return { ok: true, integrity: await builds.integrity(id) }
        case 'update':
          return { ok: true, build: await builds.update(id, payload) }
        case 'remove':
          return { ok: true, removed: await builds.remove(id, { purge: payload.purge === true }) }
        case 'export':
          return { ok: true, export: await builds.exportBuild(id, payload) }
        case 'snapshot':
          return { ok: true, snapshot: await createSnapshot(build.path, { label: payload.label || 'manual' }) }
        case 'snapshots':
          return { ok: true, snapshots: await listSnapshots(build.path) }
        case 'restore': {
          const snapshots = await listSnapshots(build.path)
          const target = String(payload.snapshotId || snapshots[0]?.id || '')
          if (!target) throw Object.assign(new Error('У этой сборки ещё нет снимков'), { code: 'ENOSNAPSHOT' })
          const restored = await restoreSnapshotSafe(build.path, target)
          await registry.addHistory(build.id, {
            kind: 'restore',
            status: 'ok',
            summary: `Откат к снимку ${target}: возвращено ${restored.restored}, удалено ${restored.removed}`,
          })
          return { ok: true, restore: restored }
        }
        case 'trash':
          return { ok: true, trash: builds.listTrash() }
        default:
          throw Object.assign(new Error(`Неизвестное действие: ${action}`), { code: 'EBADACTION' })
      }
    },
    async catalog(body) {
      await ensureState()
      return { ok: true, catalog: await builds.catalog({ refresh: body?.refresh === true }) }
    },
    async routes() {
      await ensureState()
      const llm = ctx.get('llm')
      if (!llm) return { ok: false, code: 'LLM_UNAVAILABLE', message: 'Сервис llm недоступен' }
      return { ok: true, routes: await listRoutes(ctx) }
    },
    /**
     * Диагностика вызова модели: один короткий запрос без сборки и без файлов.
     * Нужна, чтобы отличить проблему маршрута/провайдера от нашего цикла агента.
     */
    async llmProbe(body) {
      await ensureState()
      const llm = ctx.get('llm')
      if (!llm) return { ok: false, code: 'LLM_UNAVAILABLE', message: 'Сервис llm недоступен' }
      const variant = String(body?.variant || 'plain')
      const fallback = defaultRoute()
      const route = {
        provider: body?.provider || fallback.provider,
        model: body?.model || fallback.model,
      }
      const options = {
        provider: route.provider,
        model: route.model,
        system: 'Ты короткий эхо-бот. Отвечай одним словом.',
        messages: [{ role: 'user', content: [{ type: 'text', text: 'ping' }] }],
        maxTokens: 16,
      }
      if (variant === 'tools') options.tools = AGENT_TOOLS
      if (variant === 'system') options.system = buildSystemPrompt({ build: { name: 'Проба', version: '0.0.0' }, staticFiles: [] })
      const started = Date.now()
      const chunks = []
      let text = ''
      let reasoning = ''
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 90000)
      options.signal = controller.signal
      try {
        for await (const chunk of llm.stream(options)) {
          chunks.push(chunk.type)
          if (chunk.type === 'text-delta') text += chunk.text
          if (chunk.type === 'reasoning-delta') reasoning += chunk.text
          if (chunk.type === 'finish' && chunk.reason?.kind === 'error') {
            throw new AgentError(chunk.reason?.failure?.message || 'Модель прервала ответ', 'PROVIDER_ERROR')
          }
          if (chunks.length > 400) break
        }
        return {
          ok: true,
          variant,
          provider: route.provider,
          model: route.model,
          ms: Date.now() - started,
          text: text.slice(0, 400),
          reasoning: reasoning.slice(0, 200),
          chunks: [...new Set(chunks)],
        }
      } catch (error) {
        return {
          ok: false,
          variant,
          provider: route.provider,
          model: route.model,
          ms: Date.now() - started,
          code: error?.code || 'EPROBE',
          message: error?.message || String(error),
          chunks: [...new Set(chunks)],
        }
      } finally {
        clearTimeout(timer)
      }
    },
    async files(body) {
      await ensureState()
      const build = registry.require(String(body?.id || ''))
      const info = await stat(build.path).catch(() => null)
      return {
        ok: true,
        build: {
          id: build.id,
          name: build.name,
          path: build.path,
          exeName: build.exeName,
          status: build.status,
          dshVersion: build.dshVersion,
          files: build.files,
          bytes: build.bytes,
          history: build.history || [],
          integrity: build.integrity || null,
          exists: Boolean(info?.isDirectory()),
        },
      }
    },
    async buildFile(body) {
      await ensureState()
      const build = registry.require(String(body?.id || ''))
      const absolute = resolveInside(build.path, String(body?.path || ''))
      const info = await stat(absolute).catch(() => null)
      if (!info || !info.isFile()) throw Object.assign(new Error('Файл не найден'), { code: 'ENOENT' })
      if (info.size > 2 * 1024 * 1024) throw Object.assign(new Error('Файл больше 2 МБ, откройте его в редакторе'), { code: 'ETOOLARGE' })
      return { ok: true, content: await readFile(absolute, 'utf8'), bytes: info.size }
    },
    /** Ручная правка файла сборки: страховка, если ИИ-редактор недоступен. */
    async writeFile(body) {
      await ensureState()
      const build = registry.require(String(body?.id || ''))
      const absolute = resolveInside(build.path, String(body?.path || ''))
      if (typeof body?.content !== 'string') throw Object.assign(new Error('Нет содержимого файла'), { code: 'EBADREQ' })
      if (Buffer.byteLength(body.content) > 3 * 1024 * 1024) {
        throw Object.assign(new Error('Файл больше 3 МБ'), { code: 'ETOOLARGE' })
      }
      const target = resolve(absolute)
      const info = await stat(target).catch(() => null)
      if (info?.isDirectory()) throw Object.assign(new Error('Это каталог'), { code: 'EBADREQ' })
      if (info) {
        const backupDir = join(build.path, '.forge', 'backups')
        await mkdir(backupDir, { recursive: true })
        const stamp = new Date().toISOString().replace(/[:.]/g, '-')
        const relativePath = relative(build.path, target).replace(/[\\/]+/g, '__')
        await copyFile(target, join(backupDir, `${relativePath}.${stamp}.bak`)).catch(() => {})
      }
      await mkdir(dirname(target), { recursive: true })
      await writeTextAtomic(target, body.content)
      await registry.addHistory(build.id, {
        kind: 'edit',
        status: 'ok',
        summary: `Правка файла ${toPosix(relative(build.path, target))}`,
      })
      return { ok: true, path: toPosix(relative(build.path, target)), backup: Boolean(info) }
    },
    async chatStart(body) {
      await ensureState()
      const buildId = String(body?.buildId || '')
      const build = buildId ? registry.require(buildId) : null
      if (!build) throw Object.assign(new Error('Сборка не найдена'), { code: 'ENOBUILD' })
      const controller = new AbortController()
      const jobId = `chat-${Date.now().toString(36)}-${(chatCounter += 1).toString(36)}`
      const job = { id: jobId, buildId, events: [], listeners: new Set(), done: false, controller, error: null }
      chatJobs.set(jobId, job)
      const push = (event) => {
        job.events.push(event)
        if (job.events.length > 2000) job.events.splice(0, 500)
        for (const listener of job.listeners) {
          try { listener(event) } catch { /* listener errors are not fatal */ }
        }
      }
      const finish = async (event) => {
        push(event)
        job.done = true
        if (event.type === 'final') {
          try {
            await registry.addHistory(build.id, {
              kind: 'ai',
              status: 'ok',
              summary: `ИИ-правка: ${String(body?.instruction || '').slice(0, 160) || 'без описания'}${event.changed?.length ? ` (${event.changed.length} файл.)` : ''}`,
            })
          } catch { /* history is best-effort */ }
        } else if (event.type === 'error') {
          try {
            await registry.addHistory(build.id, { kind: 'ai', status: 'error', summary: String(event.message || '').slice(0, 200) })
          } catch { /* ignore */ }
        }
        for (const listener of job.listeners) {
          try { listener({ type: 'done' }) } catch { /* ignore */ }
        }
        job.listeners.clear()
        setTimeout(() => chatJobs.delete(jobId), 10 * 60 * 1000).unref?.()
      }
      ;(async () => {
        try {
          for await (const event of runChat(ctx, {
            build: { name: build.name, version: build.dshVersion },
            buildDir: build.path,
            messages: body?.messages || [],
            hint: body?.hint || 'custom',
            instruction: body?.instruction || '',
            route: { provider: body?.provider, model: body?.model },
            signal: controller.signal,
            autoSnapshot: settings.autoSnapshot !== false,
            snapshotLimit: Math.max(1, Number(settings.keepBackups) || 3),
            snapshotLabel: 'AI edit',
          })) {
            if (controller.signal.aborted) {
              await finish({ type: 'error', code: 'ABORTED', message: 'Диалог отменён' })
              return
            }
            if (event.type === 'tool-start') {
              await registry.addHistory(build.id, { kind: 'ai.tool', status: 'ok', summary: `${event.name} ${event.summary || ''}`.slice(0, 160) })
            }
            push(event)
          }
        } catch (error) {
          const err = error instanceof AgentError ? error : new AgentError(error?.message || String(error), error?.code || 'EAGENT')
          await finish({ type: 'error', code: err.code, message: err.message })
        }
      })()
      return { ok: true, jobId }
    },
    async chatCancel(body) {
      const job = chatJobs.get(String(body?.jobId || ''))
      if (!job) return { ok: false, code: 'ENOJOB', message: 'Диалог не найден' }
      job.controller.abort()
      return { ok: true }
    },
    async installedSources() {
      await ensureState()
      const source = await builds.source()
      const described = await describeInstallation(source)
      const scan = await scanInstallation(source.resourcesDir).catch((error) => ({ error: error.message }))
      return { ok: true, source: { ...described, layout: source.layout }, scan }
    },
  }

  const route = (name, handler, { method = 'POST' } = {}) => ({
    kind: 'exact',
    path: `${PREFIX}/${name}`,
    async handler(req, res) {
      if (!isLocalRequest(req)) return writeJson(res, 403, { ok: false, code: 'EREMOTE', message: 'только локальные запросы' })
      // Маршрут объявлен как чтение: панель ходит сюда POST-хелпером, curl — GET.
      const readOnly = method === 'GET'
      if (!readOnly && req.method !== 'POST') return writeJson(res, 405, { ok: false, code: 'EMETHOD', message: 'нужен POST' })
      try {
        const body = readOnly || req.method === 'GET' ? parseQuery(req.url) : await readJsonBody(req)
        const result = await handler(body)
        writeJson(res, result?.ok === false ? 400 : 200, result)
      } catch (error) {
        const status = error?.code === 'ENOENT' ? 404 : error?.code === 'EBADREQ' ? 400 : 500
        logger?.warn?.(`[forge] ${name}: ${error?.message || error}`)
        writeJson(res, status, describeError(error))
      }
    },
  })

  function parseQuery(url) {
    const index = String(url || '').indexOf('?')
    if (index < 0) return {}
    const params = new URLSearchParams(String(url).slice(index + 1))
    return Object.fromEntries(params.entries())
  }

  const routes = [
    route('state', handlers.state, { method: 'GET' }),
    route('settings', (body) => handlers.settingsSave(body)),
    route('source', (body) => handlers.source(body)),
    route('installed-sources', () => handlers.installedSources(), { method: 'GET' }),
    route('create', (body) => handlers.create(body)),
    route('duplicate', (body) => handlers.duplicate(body)),
    route('action', (body) => handlers.action(body)),
    route('catalog', (body) => handlers.catalog(body)),
    route('routes', () => handlers.routes()),
    route('llm/probe', (body) => handlers.llmProbe(body)),
    route('files', (body) => handlers.files(body)),
    route('file', (body) => handlers.buildFile(body)),
    route('file/write', (body) => handlers.writeFile(body)),
    route('chat/start', (body) => handlers.chatStart(body)),
    route('chat/cancel', (body) => handlers.chatCancel(body)),
  ]

  // SSE-канал живёт отдельно: у него собственный заголовок ответа.
  const eventRoute = {
    kind: 'exact',
    path: `${PREFIX}/chat/events`,
    async handler(req, res) {
      if (!isLocalRequest(req)) return writeJson(res, 403, { ok: false, code: 'EREMOTE' })
      const params = parseQuery(req.url)
      const job = chatJobs.get(String(params.jobId || ''))
      if (!job) return writeJson(res, 404, { ok: false, code: 'ENOJOB', message: 'Диалог не найден' })
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })
      const send = (event) => {
        try { res.write(`data: ${JSON.stringify(event)}\n\n`) } catch { /* client gone */ }
      }
      for (const event of job.events) send(event)
      if (job.done) {
        send({ type: 'done' })
        res.end()
        return
      }
      let closed = false
      const listener = (event) => {
        if (closed) return
        send(event)
        if (event.type === 'done') {
          closed = true
          job.listeners.delete(listener)
          clearInterval(heartbeat)
          try { res.end() } catch { /* ignore */ }
        }
      }
      job.listeners.add(listener)
      const heartbeat = setInterval(() => {
        try { res.write(': ping\n\n') } catch { /* ignore */ }
      }, 15000)
      req.on('close', () => {
        closed = true
        job.listeners.delete(listener)
        clearInterval(heartbeat)
      })
    },
  }

  function releaseBridge() {
    jobs?.cancelAll?.().catch(() => {})
    for (const job of chatJobs.values()) job.controller.abort()
    chatJobs.clear()
    jobListeners.clear()
  }

  // webServer появляется не сразу: без inject ctx.get('webServer') === undefined
  // и плагин падает на старте (именно так ломался клон сборки).
  ctx.inject(['webServer'], (sctx) => {
    if (!sctx?.webServer || typeof sctx.webServer.register !== 'function') {
      logger?.warn?.('[forge] web server is unavailable, the HTTP bridge was not registered')
      return () => {}
    }
    ctx.effect(() => {
      const disposers = [...routes, eventRoute].map((entry) => sctx.webServer.register(entry))
      return () => {
        for (const dispose of disposers) {
          try { dispose?.() } catch { /* ignore */ }
        }
        releaseBridge()
      }
    }, 'dsh-forge: http bridge')
  })

  // Инициализация в фоне: регистрация маршрутов не должна ждать диск.
  ensureState().catch((error) => logger?.error?.(`[forge] initialization failed: ${error?.message || error}`))

  ctx.inject(['tools'], (sctx) => {
    const forgeTool = async ({ buildId, action, payload }) => {
      await ensureState()
      return handlers.action({ id: buildId, action, payload })
    }
    const tools = [
      {
        name: 'forge_list_builds',
        description: 'List DSH Forge builds: id, name, version, state and size. Use it before any other forge tool.',
        parameters: toolSchema({}, []),
        async execute() {
          await ensureState()
          return {
            builds: registry.list({ includeRemoved: false }).map((build) => ({
              id: build.id,
              name: build.name,
              version: build.dshVersion,
              status: build.status,
              bytes: build.bytes,
              running: Boolean(builds.launched?.has?.(build.id)),
            })),
          }
        },
      },
      {
        name: 'forge_create_build',
        description: 'Create a new independent DSH build from the installed DeepSeek Harness. Takes about a minute and a gigabyte of disk.',
        parameters: toolSchema({
          name: { type: 'string', description: 'Human readable build name, for example "My theme".' },
          description: { type: 'string', description: 'Optional one line description.' },
        }, ['name']),
        async execute(args) {
          await ensureState()
          const build = await builds.create({ name: args.name, description: args.description })
          return { id: build.id, name: build.name, status: build.status, path: build.path }
        },
      },
      {
        name: 'forge_launch_build',
        description: 'Launch or stop an existing build. Launch returns the process id.',
        parameters: toolSchema({
          id: { type: 'string', description: 'Build id from forge_list_builds.' },
          action: { type: 'string', enum: ['launch', 'stop'], description: 'What to do. Default launch.' },
        }, ['id']),
        async execute(args) {
          return forgeTool({ buildId: args.id, action: args.action || 'launch' })
        },
      },
      {
        name: 'forge_build_action',
        description: 'Run a build maintenance action: integrity check, open folder, rename/update fields, remove, export or import.',
        parameters: toolSchema({
          id: { type: 'string', description: 'Build id.' },
          action: { type: 'string', enum: ['integrity', 'open', 'update', 'remove', 'export', 'import'], description: 'Action name.' },
          payload: { type: 'string', description: 'Action arguments as a JSON object string, for example {"name":"New name"} for update or {"file":"C:/builds/x.dshbuild"} for import.' },
        }, ['id', 'action']),
        async execute(args) {
          let payload = args.payload
          if (typeof payload === 'string' && payload.trim()) {
            try { payload = JSON.parse(payload) } catch { throw new AgentError('payload must be a JSON object', 'EBADPAYLOAD') }
          }
          return forgeTool({ buildId: args.id, action: args.action, payload })
        },
      },
      {
        name: 'forge_modify_build',
        description: 'Ask the Forge AI editor to change files inside one build. Returns a short summary of what changed.',
        parameters: toolSchema({
          id: { type: 'string', description: 'Build id.' },
          instruction: { type: 'string', description: 'What to change, in natural language.' },
          hint: { type: 'string', description: 'Optional scenario: version, name, theme, panel, tool, startup, model, custom.' },
        }, ['id', 'instruction']),
        async execute(args) {
          await ensureState()
          const build = registry.require(String(args.id || ''))
          const events = []
          for await (const event of runChat(ctx, {
            build: { name: build.name, version: build.dshVersion },
            buildDir: build.path,
            messages: [{ role: 'user', text: String(args.instruction || '') }],
            hint: args.hint || 'custom',
            instruction: String(args.instruction || ''),
          })) {
            events.push(event)
          }
          const final = events.filter((event) => event.type === 'final').pop()
          const failed = events.filter((event) => event.type === 'error').pop()
          if (failed) throw new AgentError(failed.message, failed.code || 'EAGENT')
          return {
            text: final?.text || '',
            changed: final?.changed || [],
            steps: final?.steps || 0,
          }
        },
      },
    ]

    tools.push({
      name: 'forge_restore_snapshot',
      description: 'Restore files of a build from the latest AI-edit snapshot (or from a specific snapshot id). Useful to undo an experiment.',
      parameters: toolSchema({
        id: { type: 'string', description: 'Build id.' },
        snapshotId: { type: 'string', description: 'Optional snapshot id from the build state; the newest snapshot is used by default.' },
      }, ['id']),
      async execute(args) {
        return forgeTool({ buildId: args.id, action: 'restore', payload: { snapshotId: args.snapshotId } })
      },
    })
    const defaultOutput = {
      schema: { type: 'object' },
      render(args, value) {
        return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2).slice(0, 8000) }]
      },
    }
    const disposers = tools.map((tool) => sctx.tools.register({
      ...tool,
      output: tool.output || defaultOutput,
    }))
    return () => {
      for (const dispose of disposers) {
        try { dispose?.() } catch { /* ignore */ }
      }
    }
  })
}
