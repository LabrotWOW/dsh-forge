/**
 * Durable registry of Forge builds.
 *
 * All state lives in `<forgeRoot>/builds.json`. Writes are atomic (tmp + rename)
 * and every write leaves a rotating backup, so a crash or a bad edit can never
 * cost the library. Trash, staging and snapshots live next to the registry.
 */
import { copyFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { readJson, writeJsonAtomic, ensureDir, pathExists, removeTree, sleep, uniquePath } from './fsutil.js'

export const SCHEMA_VERSION = 2

export const DEFAULT_SETTINGS = {
  buildsRoot: '',
  exportDir: '',
  installPath: '',
  seedProfilePath: '',
  copyFramework: true,
  copyRuntime: true,
  seedProfile: true,
  credentialSharing: true,
  keepBackups: 3,
  maxParallelJobs: 1,
  defaultPort: 0,
  launchArgs: [],
  autoSnapshot: true,
}

function emptyState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    settings: { ...DEFAULT_SETTINGS },
    builds: [],
    events: [],
  }
}

function migrate(raw) {
  const state = emptyState()
  if (!raw || typeof raw !== 'object') return state
  state.createdAt = raw.createdAt || state.createdAt
  state.settings = { ...DEFAULT_SETTINGS, ...(raw.settings || {}) }
  const builds = Array.isArray(raw.builds) ? raw.builds : []
  state.builds = builds
    .filter((build) => build && typeof build.id === 'string' && typeof build.path === 'string')
    .map((build) => ({
      tags: [],
      notes: '',
      pinned: false,
      status: 'ready',
      history: [],
      launchCount: 0,
      ...build,
    }))
  state.events = Array.isArray(raw.events) ? raw.events.slice(-300) : []
  state.schemaVersion = SCHEMA_VERSION
  return state
}

export class Registry {
  constructor(root) {
    this.root = root
    this.file = join(root, 'builds.json')
    this.trashDir = join(root, 'trash')
    this.stagingDir = join(root, '.staging')
    this.backupsDir = join(root, 'backups')
    this.cacheDir = join(root, 'cache')
    this.snapshotsDir = join(root, 'snapshots')
    this.state = emptyState()
    this.loaded = false
    this.writing = Promise.resolve()
  }

  get settings() {
    return this.state.settings
  }

  async init() {
    await ensureDir(this.root)
    await ensureDir(this.backupsDir)
    await ensureDir(this.trashDir)
    await ensureDir(this.stagingDir)
    await ensureDir(this.cacheDir)
    await ensureDir(this.snapshotsDir)
    await this.load()
    return this
  }

  async load() {
    const raw = await readJson(this.file, null)
    this.state = migrate(raw)
    this.loaded = true
    if (!raw) await this.save('init')
    return this.state
  }

  /** Serialized atomic save with backup rotation. */
  async save(reason = 'update') {
    this.writing = this.writing.then(async () => {
      this.state.updatedAt = new Date().toISOString()
      if (existsSync(this.file)) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-')
        const backup = join(this.backupsDir, `builds-${stamp}.json`)
        try { await copyFile(this.file, backup) } catch { /* first save */ }
        await this.pruneBackups()
      }
      await writeJsonAtomic(this.file, this.state)
      this.lastSaveReason = reason
    }).catch(() => { /* chain must survive */ })
    return this.writing
  }

  async pruneBackups() {
    const keep = Math.max(1, Number(this.settings.keepBackups) || 3)
    const entries = await readdir(this.backupsDir).catch(() => [])
    const files = entries.filter((name) => /^builds-.*\.json$/.test(name)).sort()
    while (files.length > keep) {
      const victim = files.shift()
      await removeTree(join(this.backupsDir, victim)).catch(() => {})
    }
  }

  list({ includeRemoved = false } = {}) {
    return this.state.builds
      .filter((build) => includeRemoved || !build.removedAt)
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
      })
  }

  get(id) {
    return this.state.builds.find((build) => build.id === id) || null
  }

  require(id) {
    const build = this.get(id)
    if (!build) {
      const error = new Error(`Сборка не найдена: ${id}`)
      error.code = 'ENOENT_BUILD'
      throw error
    }
    return build
  }

  async upsert(build) {
    const index = this.state.builds.findIndex((item) => item.id === build.id)
    build.updatedAt = new Date().toISOString()
    if (index >= 0) this.state.builds[index] = { ...this.state.builds[index], ...build }
    else this.state.builds.push(build)
    await this.save(`upsert:${build.id}`)
    return this.get(build.id)
  }

  async patch(id, patch) {
    const build = this.require(id)
    Object.assign(build, patch, { updatedAt: new Date().toISOString() })
    await this.save(`patch:${id}`)
    return build
  }

  async remove(id, { permanent = true } = {}) {
    const build = this.require(id)
    if (permanent) {
      this.state.builds = this.state.builds.filter((item) => item.id !== id)
    } else {
      build.removedAt = new Date().toISOString()
      build.status = 'removed'
    }
    await this.save(`remove:${id}`)
    return build
  }

  async addHistory(id, entry) {
    const build = this.require(id)
    build.history = [{ at: new Date().toISOString(), ...entry }, ...(build.history || [])].slice(0, 40)
    build.updatedAt = new Date().toISOString()
    await this.save(`history:${id}`)
    return build
  }

  async event(event) {
    this.state.events.push({
      id: `ev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      at: new Date().toISOString(),
      level: 'info',
      ...event,
    })
    if (this.state.events.length > 400) this.state.events = this.state.events.slice(-300)
    await this.save('event')
    return event
  }

  async updateSettings(patch) {
    this.state.settings = { ...this.state.settings, ...(patch || {}) }
    await this.save('settings')
    return this.state.settings
  }

  async moveToTrash(path, { label = '' } = {}) {
    if (!path || !(await pathExists(path))) return null
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const target = await uniquePath(this.trashDir, `${stamp}${label ? `-${label.replace(/[^a-z0-9-]/gi, '')}` : ''}`)
    const { moveTree } = await import('./fsutil.js')
    try {
      await moveTree(path, target)
      return target
    } catch {
      return null
    }
  }

  async gcTrash({ maxAgeDays = 14, keep = 6 } = {}) {
    const { stat } = await import('node:fs/promises')
    const names = (await readdir(this.trashDir).catch(() => [])).sort()
    const entries = []
    for (const name of names) {
      const info = await stat(join(this.trashDir, name)).catch(() => null)
      if (info) entries.push({ name, full: join(this.trashDir, name), mtimeMs: info.mtimeMs })
    }
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
    const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000
    const removed = []
    while (entries.length > 0) {
      const oldest = entries[0]
      const tooOld = oldest.mtimeMs < cutoff
      if (!tooOld && entries.length <= keep) break
      entries.shift()
      await removeTree(oldest.full).catch(() => {})
      removed.push(oldest.name)
    }
    return removed
  }
}

export async function waitFor(condition, timeoutMs = 5000, stepMs = 50) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    if (await condition()) return true
    await sleep(stepMs)
  }
  return false
}
