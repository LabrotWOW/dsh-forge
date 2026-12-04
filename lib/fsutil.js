/**
 * Filesystem helpers for DSH Forge.
 *
 * Everything here is deliberately dependency-free and Windows-aware: junctions
 * instead of directory symlinks, retries for transient EPERM/EBUSY locks that
 * antivirus and the running Electron process cause, and atomic JSON writes so a
 * crash never leaves a build record half-written.
 */
import {
  access,
  chmod,
  copyFile,
  lstat,
  link,
  mkdir,
  open,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  statfs,
  symlink,
  unlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { homedir, tmpdir } from 'node:os'

export const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY', 'EMFILE', 'ENFILE'])

export class FsError extends Error {
  constructor(message, code = 'EFS', cause) {
    super(message)
    this.name = 'FsError'
    this.code = code
    this.cause = cause
  }
}

export function toPosix(value) {
  return String(value || '').replace(/\\/g, '/')
}

export function humanBytes(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = n / 1024
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`
}

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i',
  й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
  у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '',
  э: 'e', ю: 'yu', я: 'ya',
}

export function slugify(value, fallback = 'build') {
  const text = String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // Кириллица в имени сборки не должна превращаться в пустую строку:
    // идентификатор и имя папки нужны читаемыми.
    .replace(/[а-яё]/g, (letter) => TRANSLIT[letter] ?? '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return text || fallback
}

/** True when `child` resolves inside `parent` (both absolute). */
export function assertInside(parent, child, label = 'path') {
  const p = resolve(parent)
  const c = resolve(child)
  const rel = relative(p, c)
  if (rel === '') return c
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new FsError(`${label} escapes ${p}: ${c}`, 'EOUTSIDE')
  }
  return c
}

export function inside(parent, child) {
  try {
    assertInside(parent, child)
    return true
  } catch {
    return false
  }
}

export async function pathExists(target) {
  try {
    await access(target)
    return true
  } catch {
    return false
  }
}

export async function lstatOrNull(target) {
  try {
    return await lstat(target)
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null
    throw error
  }
}

export async function statOrNull(target) {
  try {
    return await stat(target)
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return null
    throw error
  }
}

export async function ensureDir(target) {
  await mkdir(target, { recursive: true })
  return target
}

export function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms))
}

/** Retry a filesystem operation on Windows lock errors. */
export async function withRetry(operation, label, attempts = 6) {
  let lastError
  for (let i = 0; i < attempts; i++) {
    try {
      return await operation()
    } catch (error) {
      lastError = error
      if (!error || !RETRY_CODES.has(error.code) || i === attempts - 1) throw error
      await sleep(120 * (i + 1))
    }
  }
  throw new FsError(`${label} failed: ${lastError?.message}`, 'ERETRY', lastError)
}

export async function removeTree(target) {
  const stat = await lstatOrNull(target)
  if (!stat) return false
  await withRetry(() => rm(target, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }), `remove ${target}`)
  return true
}

export async function sizeOfTree(root) {
  let files = 0
  let bytes = 0
  const stack = [root]
  while (stack.length > 0) {
    const current = stack.pop()
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isSymbolicLink()) {
        files += 1
      } else if (entry.isFile()) {
        files += 1
        try { bytes += (await stat(full)).size } catch { /* raced */ }
      }
    }
  }
  return { files, bytes }
}

export async function freeSpace(target) {
  try {
    const stats = await statfs(target)
    return { total: stats.blocks * stats.bsize, free: stats.bavail * stats.bsize }
  } catch {
    return { total: 0, free: 0 }
  }
}

export async function sha256File(file) {
  return await new Promise((done, fail) => {
    const hash = createHash('sha256')
    const stream = createReadStream(file)
    stream.on('error', fail)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => done(hash.digest('hex')))
  })
}

export async function sha256Text(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export async function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

/**
 * Hash a set of files: one SHA-256 per file, then a stable aggregate over the
 * sorted "relative/path\0hash" lines. Independent of mtimes, so two builds with
 * identical content compare equal.
 */
export async function hashTree(root, options = {}) {
  const { limit = Infinity, skip = () => false } = options
  const files = []
  const stack = ['']
  while (stack.length > 0) {
    const rel = stack.pop()
    const abs = join(root, rel)
    let entries
    try {
      entries = await readdir(abs, { withFileTypes: true })
    } catch {
      continue
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      if (skip(childRel)) continue
      if (entry.isDirectory()) stack.push(childRel)
      else if (entry.isSymbolicLink()) files.push({ rel: childRel, hash: 'link', size: 0 })
      else if (entry.isFile()) {
        const full = join(root, childRel)
        try {
          const info = await stat(full)
          files.push({ rel: childRel, hash: await sha256File(full), size: info.size })
        } catch { /* raced */ }
        if (files.length >= limit) break
      }
    }
    if (files.length >= limit) break
  }
  files.sort((a, b) => a.rel.localeCompare(b.rel))
  const aggregate = createHash('sha256')
  let bytes = 0
  for (const file of files) {
    aggregate.update(`${file.rel}\0${file.hash}\n`)
    bytes += file.size
  }
  return { hash: aggregate.digest('hex'), files: files.length, bytes }
}

export async function readJson(file, fallback) {
  try {
    const text = await readFile(file, 'utf8')
    return JSON.parse(text)
  } catch (error) {
    if (fallback !== undefined && error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return fallback
    if (fallback !== undefined && error instanceof SyntaxError) return fallback
    throw error
  }
}

export async function writeJsonAtomic(file, value) {
  await ensureDir(dirname(file))
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  await withRetry(() => rename(tmp, file), `rename ${file}`)
  return file
}

export async function writeTextAtomic(file, text) {
  await ensureDir(dirname(file))
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, text, 'utf8')
  await withRetry(() => rename(tmp, file), `rename ${file}`)
  return file
}

export async function appendLine(file, line) {
  await ensureDir(dirname(file))
  const handle = await open(file, 'a')
  try {
    await handle.write(`${line}\n`)
  } finally {
    await handle.close()
  }
}

/** Small concurrency pool shared by copy/extract/import loops. */
export class Pool {
  constructor(limit = 8) {
    this.limit = Math.max(1, limit)
    this.active = 0
    this.queue = []
  }

  get full() {
    return this.active >= this.limit
  }

  async run(task) {
    if (this.active >= this.limit) {
      await new Promise((done) => this.queue.push(done))
    }
    this.active += 1
    try {
      return await task()
    } finally {
      this.active -= 1
      const next = this.queue.shift()
      if (next) next()
    }
  }

  async drain() {
    while (this.active > 0 || this.queue.length > 0) await sleep(20)
  }
}

async function copyOneFile(source, target, options) {
  const { preserveTimes = true, hardlink = false } = options
  const info = await stat(source)
  const exists = await statOrNull(target)
  if (exists && exists.size === info.size && options.skipIdentical !== false) {
    try {
      if ((await sha256File(source)) === (await sha256File(target))) {
        if (preserveTimes) await utimes(target, info.atime, info.mtime)
        return { copied: false, bytes: 0 }
      }
    } catch { /* fall through to copy */ }
  }
  await ensureDir(dirname(target))
  if (hardlink) {
    try {
      if (exists) await unlink(target)
      await link(source, target)
      return { copied: true, bytes: info.size }
    } catch { /* fall back to a real copy */ }
  }
  await withRetry(() => copyFile(source, target), `copy ${source}`)
  if (preserveTimes) {
    try { await utimes(target, info.atime, info.mtime) } catch { /* best effort */ }
  }
  return { copied: true, bytes: info.size }
}

async function copySymlink(source, target, options) {
  let linkTarget
  try {
    linkTarget = await readlink(source)
  } catch {
    return { copied: false, bytes: 0 }
  }
  await ensureDir(dirname(target))
  const existing = await lstatOrNull(target)
  if (existing) await removeTree(target)
  try {
    const info = await stat(source).catch(() => null)
    const type = info && info.isDirectory() ? (process.platform === 'win32' ? 'junction' : 'dir') : 'file'
    await symlink(linkTarget, target, type)
    return { copied: true, bytes: 0 }
  } catch (error) {
    if (options.strictSymlinks) throw error
    return { copied: false, bytes: 0, skippedLink: true }
  }
}

/**
 * Recursively copy `source` into `target`.
 * @param {string} source
 * @param {string} target
 * @param {{ filter?: (rel:string, abs:string, entry: import('node:fs').Dirent) => boolean,
 *           onProgress?: (state: {files:number,bytes:number,current:string}) => void,
 *           hardlink?: boolean, concurrency?: number, skipIdentical?: boolean,
 *           strictSymlinks?: boolean, preserveTimes?: boolean }} options
 */
export async function copyTree(source, target, options = {}) {
  const {
    filter,
    hardlink = false,
    concurrency = 8,
    onProgress,
    skipIdentical = false,
    strictSymlinks = false,
  } = options
  const stats = { files: 0, bytes: 0, links: 0, skipped: 0, errors: [] }
  const pool = new Pool(concurrency)
  const pending = []
  const flushIfNeeded = async () => {
    if (pending.length < concurrency * 8) return
    await Promise.all(pending.splice(0))
  }
  let lastReport = 0

  const report = (current, force = false) => {
    const now = Date.now()
    if (!onProgress) return
    if (!force && now - lastReport < 250) return
    lastReport = now
    onProgress({ files: stats.files, bytes: stats.bytes, current })
  }

  const walk = async (rel) => {
    const abs = rel ? join(source, rel) : source
    let entries
    try {
      entries = await readdir(abs, { withFileTypes: true })
    } catch (error) {
      if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return
      throw error
    }
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      const childAbs = join(abs, entry.name)
      if (filter && !filter(childRel, childAbs, entry)) {
        stats.skipped += 1
        continue
      }
      if (entry.isDirectory()) {
        await ensureDir(join(target, childRel))
        await walk(childRel)
      } else if (entry.isSymbolicLink()) {
        pending.push(pool.run(async () => {
          const result = await copySymlink(childAbs, join(target, childRel), { strictSymlinks })
          if (result.copied) stats.links += 1
        }))
        await flushIfNeeded()
      } else if (entry.isFile()) {
        pending.push(pool.run(async () => {
          try {
            const result = await copyOneFile(childAbs, join(target, childRel), { hardlink, skipIdentical })
            if (result.copied) stats.files += 1
            stats.bytes += result.bytes
          } catch (error) {
            stats.errors.push({ path: childRel, message: error.message })
          }
          report(childRel)
        }))
        await flushIfNeeded()
      }
    }
  }

  await ensureDir(target)
  await walk('')
  while (pending.length > 0) await Promise.all(pending.splice(0))
  while (pool.active > 0) await sleep(20)
  report('', true)
  return stats
}

export async function moveTree(source, target) {
  await ensureDir(dirname(target))
  try {
    await withRetry(() => rename(source, target), `rename ${source}`)
    return
  } catch (error) {
    if (!['EXDEV', 'EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error
  }
  await copyTree(source, target, { hardlink: false, concurrency: 6 })
  await removeTree(source)
}

/** Move `source` into `target` keeping the last path segment. */
export async function moveInto(source, targetDir) {
  const base = source.split(/[\\/]/).filter(Boolean).pop()
  const target = join(targetDir, base)
  await moveTree(source, target)
  return target
}

export async function uniquePath(parent, base) {
  let candidate = join(parent, base)
  if (!(await pathExists(candidate))) return candidate
  for (let i = 2; i < 1000; i++) {
    candidate = join(parent, `${base}-${i}`)
    if (!(await pathExists(candidate))) return candidate
  }
  return join(parent, `${base}-${Date.now()}`)
}

export async function realPathOrNull(target) {
  try {
    return await realpath(target)
  } catch {
    return null
  }
}

export async function chmodSafe(target, mode) {
  try { await chmod(target, mode) } catch { /* Windows ACLs may reject POSIX modes */ }
}

export async function estimateCopyTime(bytes) {
  // ~120 MB/s on a typical SSD; only used for a rough progress hint.
  return Math.max(2000, Math.round((bytes / (120 * 1024 * 1024)) * 1000))
}

/**
 * Where a person expects an exported archive: the OS downloads folder.
 *
 * Electron users get the real shell path (localised folder names and redirected
 * profiles included); the plain-Node fallback checks the usual candidates and
 * finally returns `<home>/Downloads`, which is created on demand by the caller.
 */
export function resolveDownloadsDir(env = process.env) {
  if (process.versions && process.versions.electron) {
    try {
      const { app } = createRequire(import.meta.url)('electron')
      const dir = app?.getPath?.('downloads')
      if (dir) return dir
    } catch {
      // Not available in this runtime — fall through to the filesystem checks.
    }
  }
  const home = env.USERPROFILE || env.HOME || homedir()
  const candidates = [
    env.XDG_DOWNLOAD_DIR,
    join(home, 'Downloads'),
    join(home, 'Загрузки'),
    join(home, 'Downloads', 'Загрузки'),
  ].filter(Boolean)
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) return candidate
    } catch {
      // ignore unreadable candidates
    }
  }
  return join(home, 'Downloads')
}

export function tempDir(prefix = 'dsh-forge-') {
  return join(tmpdir(), `${prefix}${process.pid}-${Date.now()}`)
}

export function homeDir() {
  return homedir()
}

export function joinPath(...parts) {
  return join(...parts)
}

export function splitLines(text) {
  return String(text || '').split(/\r?\n/)
}

export { sep }
