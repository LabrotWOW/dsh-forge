import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply } from '../lib/index.js'
import { appIdFor } from '../lib/builds.js'
import { slugify } from '../lib/fsutil.js'

// Электрон строит userData из productName и падает на не-ASCII пути, поэтому
// имя приложения обязано оставаться латиницей.
test('application id stays ASCII for any build name', () => {
  assert.equal(appIdFor('build-0lce'), 'dsh-forge-build-0lce')
  assert.equal(appIdFor('Сборка Тест'), 'dsh-forge-build')
  assert.match(appIdFor('Моя-Тема-2'), /^dsh-forge-[a-z0-9-]+$/)
  assert.equal(appIdFor(''), 'dsh-forge-build')
})

test('Russian build names get a readable latin id', () => {
  assert.equal(slugify('Проверка Полная'), 'proverka-polnaya')
  assert.equal(slugify('Моя тема 2'), 'moya-tema-2')
  assert.equal(slugify('???'), 'build')
})

// Запись состояния идёт фоном: даём ей договорить, иначе rmdir падает ENOTEMPTY.
async function cleanup(root) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      await rm(root, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt === 7) throw error
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
  }
}

function fakeContext({ llm } = {}) {
  const routes = new Map()
  const tools = new Map()
  const effects = []
  const services = {
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
    llm: llm || undefined,
    logger: { warn() {}, error() {}, info() {} },
  }
  const ctx = {
    get(name) { return services[name] },
    effect(fn) {
      const dispose = fn()
      effects.push(dispose)
      return () => { try { dispose?.() } catch { /* ignore */ } }
    },
    inject(names, callback) {
      if (names.includes('tools')) {
        callback({ tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name) } } })
        return
      }
      // Мост веб-сервера регистрируется внутри inject(['webServer']): ждём сервис,
      // иначе ctx.get('webServer') ещё undefined в момент apply.
      if (names.includes('webServer')) {
        callback({
          webServer: services.webServer,
          effect(fn) { const dispose = fn(); effects.push(dispose); return () => { try { dispose?.() } catch { /* ignore */ } } },
        })
      }
    },
    disposeAll() { for (const dispose of effects) { try { dispose?.() } catch { /* ignore */ } } },
  }
  return { ctx, routes, tools }
}

function fakeRequest({ method = 'GET', url = '/', body = null } = {}) {
  const chunks = body === null ? [] : [Buffer.from(JSON.stringify(body))]
  return {
    method,
    url,
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:14937' },
    async *[Symbol.asyncIterator]() { for (const chunk of chunks) yield chunk },
  }
}

function fakeResponse() {
  const state = { status: 0, headers: {}, body: '' }
  return {
    state,
    writeHead(status, headers) { state.status = status; state.headers = headers || {} },
    write(chunk) { state.body += String(chunk); return true },
    end(chunk) { if (chunk) state.body += String(chunk) },
    json() { return JSON.parse(state.body) },
  }
}

async function callRoute(routes, path, body, { method = 'POST' } = {}) {
  const route = routes.get(path)
  assert.ok(route, `маршрут ${path} не зарегистрирован`)
  const req = fakeRequest({ method, url: path, body: method === 'GET' ? null : body })
  const res = fakeResponse()
  await route.handler(req, res)
  return { status: res.state.status, payload: res.json() }
}

test('host plugin registers bridge routes and tools, serves state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'forge-host-'))
  try {
    const { ctx, routes, tools } = fakeContext()
    apply(ctx, { buildsRoot: root })
    assert.ok(routes.has('/api/forge/state'))
    assert.ok(routes.has('/api/forge/create'))
    assert.ok(routes.has('/api/forge/chat/start'))
    assert.ok(routes.has('/api/forge/chat/events'))
    assert.ok(tools.has('forge_list_builds'))
    assert.ok(tools.has('forge_create_build'))

    const state = await callRoute(routes, '/api/forge/state', null, { method: 'GET' })
    assert.equal(state.status, 200)
    assert.equal(state.payload.ok, true)
    assert.ok(Array.isArray(state.payload.builds))
    assert.equal(state.payload.paths.buildsRoot, root)

    // Панель ходит единым POST-хелпером: GET-маршрут обязан отвечать и на POST,
    // иначе клиент видит «Не удалось связаться с хостом» и список сборок пуст.
    const statePost = await callRoute(routes, '/api/forge/state', {}, { method: 'POST' })
    assert.equal(statePost.status, 200)
    assert.equal(statePost.payload.ok, true)

    const saved = await callRoute(routes, '/api/forge/settings', { keepBackups: 5, maxParallelJobs: 2 })
    assert.equal(saved.payload.settings.keepBackups, 5)

    const stored = JSON.parse(await readFile(join(root, 'builds.json'), 'utf8'))
    assert.equal(stored.settings.keepBackups, 5)

    const missing = await callRoute(routes, '/api/forge/chat/start', { buildId: 'nope', messages: [] })
    assert.ok(missing.payload.ok === false)

    const noLlm = await callRoute(routes, '/api/forge/routes', {})
    assert.equal(noLlm.payload.ok, false)
    assert.equal(noLlm.payload.code, 'LLM_UNAVAILABLE')

    // Импорт адресуется файлу: запрос без id не должен падать «Не указан id».
    const importNoFile = await callRoute(routes, '/api/forge/action', { id: '', action: 'import' })
    assert.equal(importNoFile.payload.code, 'EBADREQ')
    assert.match(importNoFile.payload.message, /dshbuild/i)

    const listed = await tools.get('forge_list_builds').execute({})
    assert.deepEqual(listed.builds, [])

    // Модель получает parameters как JSON Schema. Карта свойств вместо схемы
    // ломает запрос к провайдеру (400 Invalid schema), поэтому проверяем форму.
    for (const [name, def] of tools) {
      assert.equal(def.parameters?.type, 'object', `${name}: parameters.type`)
      assert.equal(typeof def.parameters.properties, 'object', `${name}: properties`)
      assert.ok(Array.isArray(def.parameters.required), `${name}: required`)
      assert.ok(def.output && def.description, `${name}: output и description`)
    }
    ctx.disposeAll()
  } finally {
    await cleanup(root)
  }
})

test('state route rejects non-local callers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'forge-host-'))
  try {
    const { ctx, routes } = fakeContext()
    apply(ctx, { buildsRoot: root })
    const route = routes.get('/api/forge/state')
    const req = fakeRequest({ url: '/api/forge/state' })
    req.socket.remoteAddress = '10.0.0.5'
    req.headers.host = 'example.com'
    const res = fakeResponse()
    await route.handler(req, res)
    assert.equal(res.state.status, 403)
    ctx.disposeAll()
  } finally {
    await cleanup(root)
  }
})
