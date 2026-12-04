/**
 * Minimal, dependency-free reader for Electron `.asar` archives.
 *
 * Layout of an asar file:
 *   [u32 = 4][u32 headerSize][u32 headerSize + 4][u32 jsonLength][ JSON ... padding ]
 *   [ file data ... ]
 * `dataOffset = 8 + headerSize`; every file entry carries an offset relative to it.
 * Files marked `unpacked: true` are stored next to the archive in `<asar>.unpacked`.
 *
 * This module deliberately avoids `@electron/asar` so the Forge host plugin can
 * extract the stock app.asar from plain Node as well as from inside Electron.
 */
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

export class AsarError extends Error {
  constructor(message, code = 'EASAR') {
    super(message)
    this.name = 'AsarError'
    this.code = code
  }
}

/** asar headers serialize 64-bit offsets/sizes as strings; normalize them. */
function toNumber(value) {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim() !== '') return Number(value)
  if (typeof value === 'bigint') return Number(value)
  return 0
}

/**
 * Run `fn` with Electron's asar interception disabled.
 *
 * Inside Electron every `fs` call on a path ending in `.asar` is rewritten as
 * "look inside the archive": `openSync(app.asar)` then fails with
 * `ENOENT,  not found in <archive>` because the empty inner path does not exist.
 * We read that file as a plain binary container, so the trap must be off while
 * the descriptor is opened and while raw bytes are read.
 */
function withoutAsarTrap(fn) {
  const previous = process.noAsar
  process.noAsar = true
  try {
    return fn()
  } finally {
    process.noAsar = previous
  }
}

export class AsarArchive {
  constructor(file) {
    this.file = file
    this.fd = -1
    this.size = 0
    this.header = null
    this.dataOffset = 0
    this.unpackedRoot = file + '.unpacked'
    this.#open()
  }

  #open() {
    withoutAsarTrap(() => {
      if (!existsSync(this.file)) throw new AsarError(`asar not found: ${this.file}`, 'ENOENT')
      this.size = statSync(this.file).size
      this.fd = openSync(this.file, 'r')
      try {
        const head = Buffer.alloc(16)
        if (readSync(this.fd, head, 0, 16, 0) !== 16) throw new AsarError('asar header truncated')
        if (head.readUInt32LE(0) !== 4) throw new AsarError('not an asar archive (bad prologue)')
        const headerSize = head.readUInt32LE(4)
        const jsonLength = head.readUInt32LE(12)
        if (jsonLength <= 0 || jsonLength > this.size || headerSize > this.size) {
          throw new AsarError('asar header sizes are inconsistent')
        }
        this.dataOffset = 8 + headerSize
        const json = Buffer.alloc(jsonLength)
        if (readSync(this.fd, json, 0, jsonLength, 16) !== jsonLength) throw new AsarError('asar header truncated')
        this.header = JSON.parse(json.toString('utf8'))
        if (!this.header || typeof this.header !== 'object' || typeof this.header.files !== 'object') {
          throw new AsarError('asar header has no file table')
        }
      } catch (error) {
        this.close()
        if (error instanceof AsarError) throw error
        throw new AsarError(`cannot read asar header: ${error.message}`)
      }
    })
  }

  get isOpen() {
    return this.fd >= 0
  }

  close() {
    if (this.fd >= 0) {
      try { closeSync(this.fd) } catch { /* already closed */ }
      this.fd = -1
    }
  }

  /** Resolve `relPath` (forward slashes) to a header node, or undefined. */
  #node(relPath) {
    const parts = String(relPath || '').split('/').filter(Boolean)
    let node = this.header
    for (const part of parts) {
      if (!node || typeof node !== 'object' || !node.files || !(part in node.files)) return undefined
      node = node.files[part]
    }
    return node
  }

  exists(relPath) {
    return this.#node(relPath) !== undefined
  }

  stat(relPath) {
    const node = this.#node(relPath)
    if (!node) return undefined
    if (node.files) return { type: 'directory' }
    if (node.link) return { type: 'link', target: node.link }
    return { type: 'file', size: toNumber(node.size), unpacked: node.unpacked === true }
  }

  /** Iterate every file (not directory) entry: { path, size, unpacked }. */
  *walk(relPath = '') {
    const normalized = String(relPath || '').replace(/^\/+|\/+$/g, '')
    const startNode = normalized ? this.#node(normalized) : this.header
    if (!startNode) return
    const stack = [[normalized, startNode]]
    while (stack.length > 0) {
      const [prefix, node] = stack.pop()
      const files = node.files || {}
      const names = Object.keys(files).sort()
      for (const name of names) {
        const child = files[name]
        const full = prefix ? `${prefix}/${name}` : name
        if (child && child.files) stack.push([full, child])
        else if (child && child.link) yield { path: full, size: 0, unpacked: false, link: child.link }
        else yield { path: full, size: toNumber(child?.size), unpacked: child?.unpacked === true }
      }
    }
  }

  read(relPath) {
    return withoutAsarTrap(() => this.#readRaw(relPath))
  }

  #readRaw(relPath) {
    const node = this.#node(relPath)
    if (!node || node.files) throw new AsarError(`not a file in asar: ${relPath}`, 'ENOENT')
    if (node.link) return this.read(node.link)
    const size = toNumber(node.size)
    const buffer = Buffer.alloc(size)
    if (size === 0) return buffer
    if (node.unpacked === true) {
      const source = join(this.unpackedRoot, ...String(relPath).split('/'))
      if (!existsSync(source)) throw new AsarError(`unpacked file missing on disk: ${source}`, 'ENOENT')
      return readFileSync(source)
    }
    let read = 0
    const start = this.dataOffset + toNumber(node.offset)
    while (read < size) {
      const n = readSync(this.fd, buffer, read, size - read, start + read)
      if (n <= 0) throw new AsarError(`short read in asar: ${relPath}`, 'EIO')
      read += n
    }
    return buffer
  }

  /**
   * Extract the archive (or a subtree) into `destination`.
   * @param {string} destination
   * @param {{ filter?: (relPath: string, entry: object) => boolean, onProgress?: (state: {done:number,total:number,bytes:number,path:string}) => void }} options
   */
  extract(destination, options = {}) {
    return withoutAsarTrap(() => this.#extractRaw(destination, options))
  }

  #extractRaw(destination, options = {}) {
    const { filter, onProgress } = options
    const root = String(destination || '')
    if (!root) throw new AsarError('extract destination is required')
    mkdirSync(root, { recursive: true })
    const entries = []
    for (const entry of this.walk()) {
      if (filter && !filter(entry.path, entry)) continue
      entries.push(entry)
    }
    const total = entries.length
    let done = 0
    let bytes = 0
    for (const entry of entries) {
      const target = join(root, ...entry.path.split('/'))
      if (entry.link) {
        mkdirSync(dirname(target), { recursive: true })
        try { if (!existsSync(target)) symlinkSync(entry.link, target) } catch { /* links are best effort */ }
      } else {
        mkdirSync(dirname(target), { recursive: true })
        if (entry.unpacked) {
          const source = join(this.unpackedRoot, ...entry.path.split('/'))
          if (existsSync(source)) copyFileSync(source, target)
          else writeFileSync(target, this.read(entry.path))
        } else {
          writeFileSync(target, this.read(entry.path))
        }
        bytes += entry.size
      }
      done += 1
      if (onProgress && (done % 250 === 0 || done === entries.length)) {
        onProgress({ done, total, bytes, path: entry.path })
      }
    }
    return { files: done, bytes, total }
  }
}

export function openAsar(file) {
  return new AsarArchive(file)
}

/** True when the path looks like an Electron asar archive (cheap probe). */
export function isAsarArchive(file) {
  if (!existsSync(file)) return false
  try {
    return withoutAsarTrap(() => {
      const fd = openSync(file, 'r')
      try {
        const head = Buffer.alloc(16)
        if (readSync(fd, head, 0, 16, 0) !== 16) return false
        return head.readUInt32LE(0) === 4 && head.readUInt32LE(12) > 0
      } finally {
        closeSync(fd)
      }
    })
  } catch {
    return false
  }
}
