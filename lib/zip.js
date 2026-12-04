/**
 * Dependency-free ZIP writer/reader used by the .dshbuild format.
 *
 * Writer: deflate-raw entries with the data-descriptor flag (bit 3), so files are
 * streamed without buffering whole builds in memory. Reader: central-directory
 * driven, path-traversal safe, CRC-verified, with per-entry streaming extraction.
 *
 * Limits: classic ZIP (no ZIP64) — a single entry or the whole archive must stay
 * under 4 GiB; builds are ~1.3 GiB so that is plenty, and the limit is explicit.
 */
import {
  createReadStream,
  createWriteStream,
  closeSync,
  openSync,
  readSync,
  writeSync,
} from 'node:fs'
import { mkdirSync, statSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createDeflateRaw, createInflateRaw, inflateRawSync } from 'node:zlib'

const SIG_LOCAL = 0x04034b50
const SIG_CENTRAL = 0x02014b50
const SIG_EOCD = 0x06054b50
const SIG_DESCRIPTOR = 0x08074b50
const MAX32 = 0xffffffff

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32Init() {
  return 0xffffffff
}

export function crc32Update(state, chunk) {
  let crc = state >>> 0
  for (let i = 0; i < chunk.length; i++) crc = CRC_TABLE[(crc ^ chunk[i]) & 0xff] ^ (crc >>> 8)
  return crc >>> 0
}

export function crc32Final(state) {
  return (state ^ 0xffffffff) >>> 0
}

export function crc32(buffer) {
  return crc32Final(crc32Update(crc32Init(), buffer))
}

function dosDateTime(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date()
  const year = Math.max(1980, d.getFullYear())
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2)
  const day = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  return { time, day }
}

export class ZipError extends Error {
  constructor(message, code = 'EZIP') {
    super(message)
    this.name = 'ZipError'
    this.code = code
  }
}

export class ZipWriter {
  constructor(file) {
    this.file = file
    this.fd = -1
    this.offset = 0
    this.entries = []
    this.closed = false
    mkdirSync(dirname(file), { recursive: true })
    this.fd = openSync(file, 'w')
  }

  #write(buffer) {
    let written = 0
    while (written < buffer.length) {
      written += writeSync(this.fd, buffer, written, buffer.length - written, this.offset + written)
    }
    this.offset += buffer.length
  }

  /**
   * Add one file to the archive.
   * @param {string} absolutePath source file
   * @param {string} storePath forward-slash path inside the archive
   * @param {{ mtime?: Date, compress?: boolean, onProgress?: (bytes:number)=>void }} options
   */
  async addFile(absolutePath, storePath, options = {}) {
    if (this.closed) throw new ZipError('writer is closed')
    const name = normalizeEntryPath(storePath)
    const stat = statSync(absolutePath)
    if (!stat.isFile()) throw new ZipError(`not a file: ${absolutePath}`)
    if (stat.size >= MAX32) throw new ZipError(`file is too large for classic ZIP: ${absolutePath}`)
    const compress = options.compress !== false
    const method = compress ? 8 : 0
    const { time, day } = dosDateTime(options.mtime || stat.mtime)
    const nameBuf = Buffer.from(name, 'utf8')
    const localOffset = this.offset

    const header = Buffer.alloc(30)
    header.writeUInt32LE(SIG_LOCAL, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(0x0008, 6)
    header.writeUInt16LE(method, 8)
    header.writeUInt16LE(time, 10)
    header.writeUInt16LE(day, 12)
    header.writeUInt32LE(0, 14)
    header.writeUInt32LE(0, 18)
    header.writeUInt32LE(0, 22)
    header.writeUInt16LE(nameBuf.length, 26)
    header.writeUInt16LE(0, 28)
    this.#write(header)
    this.#write(nameBuf)

    let crcState = crc32Init()
    let rawBytes = 0
    let compressedBytes = 0

    const reader = createReadStream(absolutePath, { highWaterMark: 1 << 20 })
    const transform = new Transform({
      transform(chunk, _enc, callback) {
        crcState = crc32Update(crcState, chunk)
        rawBytes += chunk.length
        callback(null, chunk)
      },
    })
    const stages = [reader, transform]
    if (method === 8) stages.push(createDeflateRaw({ level: 6 }))
    const sink = new Transform({
      transform: (chunk, _enc, callback) => {
        try {
          this.#write(chunk)
          compressedBytes += chunk.length
          if (options.onProgress) options.onProgress(rawBytes)
        } catch (error) {
          callback(error)
          return
        }
        callback()
      },
    })
    stages.push(sink)
    await pipeline(...stages)

    if (compressedBytes >= MAX32 || rawBytes >= MAX32) throw new ZipError(`entry too large: ${absolutePath}`)
    const crc = crc32Final(crcState)
    const descriptor = Buffer.alloc(16)
    descriptor.writeUInt32LE(SIG_DESCRIPTOR, 0)
    descriptor.writeUInt32LE(crc, 4)
    descriptor.writeUInt32LE(compressedBytes, 8)
    descriptor.writeUInt32LE(rawBytes, 12)
    this.#write(descriptor)

    this.entries.push({
      name,
      nameBuf,
      method,
      time,
      day,
      crc,
      compressedBytes,
      rawBytes,
      localOffset,
    })
    return { name, size: rawBytes }
  }

  close() {
    if (this.closed) return { entries: this.entries.length, bytes: this.offset }
    if (this.entries.length >= 0xffff) throw new ZipError('too many entries for classic ZIP')
    const centralOffset = this.offset
    for (const entry of this.entries) {
      const record = Buffer.alloc(46)
      record.writeUInt32LE(SIG_CENTRAL, 0)
      record.writeUInt16LE(20, 4)
      record.writeUInt16LE(20, 6)
      record.writeUInt16LE(0x0008, 8)
      record.writeUInt16LE(entry.method, 10)
      record.writeUInt16LE(entry.time, 12)
      record.writeUInt16LE(entry.day, 14)
      record.writeUInt32LE(entry.crc, 16)
      record.writeUInt32LE(entry.compressedBytes, 20)
      record.writeUInt32LE(entry.rawBytes, 24)
      record.writeUInt16LE(entry.nameBuf.length, 28)
      record.writeUInt16LE(0, 30)
      record.writeUInt16LE(0, 32)
      record.writeUInt16LE(0, 34)
      record.writeUInt16LE(0, 36)
      record.writeUInt32LE(0, 38)
      record.writeUInt32LE(entry.localOffset, 42)
      this.#write(record)
      this.#write(entry.nameBuf)
    }
    const centralSize = this.offset - centralOffset
    if (centralSize >= MAX32 || this.offset >= MAX32) throw new ZipError('archive too large for classic ZIP')
    const eocd = Buffer.alloc(22)
    eocd.writeUInt32LE(SIG_EOCD, 0)
    eocd.writeUInt16LE(0, 4)
    eocd.writeUInt16LE(0, 6)
    eocd.writeUInt16LE(this.entries.length, 8)
    eocd.writeUInt16LE(this.entries.length, 10)
    eocd.writeUInt32LE(centralSize, 12)
    eocd.writeUInt32LE(centralOffset, 16)
    eocd.writeUInt16LE(0, 20)
    this.#write(eocd)
    closeSync(this.fd)
    this.fd = -1
    this.closed = true
    return { entries: this.entries.length, bytes: this.offset }
  }

  abort() {
    if (this.fd >= 0) {
      try { closeSync(this.fd) } catch { /* ignore */ }
      this.fd = -1
    }
    this.closed = true
  }
}

/** Normalize an archive entry path and reject traversal. */
export function normalizeEntryPath(value) {
  const raw = String(value || '').replace(/\\/g, '/').replace(/^\/+/, '')
  if (!raw) throw new ZipError('empty entry path')
  if (raw.includes('\0')) throw new ZipError('entry path contains NUL')
  const parts = raw.split('/')
  const clean = []
  for (const part of parts) {
    if (part === '' || part === '.') continue
    if (part === '..') throw new ZipError(`path traversal in entry: ${value}`)
    clean.push(part)
  }
  if (clean.length === 0) throw new ZipError(`entry path normalizes to nothing: ${value}`)
  return clean.join('/')
}

export class ZipReader {
  constructor(file) {
    this.file = file
    this.fd = -1
    this.entries = []
    this.#open()
  }

  #open() {
    const size = statSync(this.file).size
    this.fd = openSync(this.file, 'r')
    try {
      const tailSize = Math.min(size, 66000)
      const tail = Buffer.alloc(tailSize)
      readSync(this.fd, tail, 0, tailSize, size - tailSize)
      let eocd = -1
      for (let i = tailSize - 22; i >= 0; i--) {
        if (tail.readUInt32LE(i) === SIG_EOCD) { eocd = i; break }
      }
      if (eocd < 0) throw new ZipError('not a zip archive (no end-of-central-directory)')
      const count = tail.readUInt16LE(eocd + 10)
      const centralSize = tail.readUInt32LE(eocd + 12)
      const centralOffset = tail.readUInt32LE(eocd + 16)
      if (centralOffset === MAX32 || count === 0xffff) throw new ZipError('ZIP64 archives are not supported')
      const central = Buffer.alloc(centralSize)
      if (readSync(this.fd, central, 0, centralSize, centralOffset) !== centralSize) {
        throw new ZipError('central directory truncated')
      }
      let p = 0
      for (let i = 0; i < count; i++) {
        if (central.readUInt32LE(p) !== SIG_CENTRAL) throw new ZipError('corrupt central directory')
        const flags = central.readUInt16LE(p + 8)
        const method = central.readUInt16LE(p + 10)
        const time = central.readUInt16LE(p + 12)
        const day = central.readUInt16LE(p + 14)
        const crc = central.readUInt32LE(p + 16)
        const compressedBytes = central.readUInt32LE(p + 20)
        const rawBytes = central.readUInt32LE(p + 24)
        const nameLen = central.readUInt16LE(p + 28)
        const extraLen = central.readUInt16LE(p + 30)
        const commentLen = central.readUInt16LE(p + 32)
        const localOffset = central.readUInt32LE(p + 42)
        const name = central.toString('utf8', p + 46, p + 46 + nameLen)
        this.entries.push({
          name: normalizeEntryPath(name),
          flags,
          method,
          crc,
          compressedBytes,
          rawBytes,
          localOffset,
          mtime: dosToDate(time, day),
        })
        p += 46 + nameLen + extraLen + commentLen
      }
    } catch (error) {
      this.close()
      if (error instanceof ZipError) throw error
      throw new ZipError(`cannot read zip: ${error.message}`)
    }
  }

  close() {
    if (this.fd >= 0) {
      try { closeSync(this.fd) } catch { /* ignore */ }
      this.fd = -1
    }
  }

  list() {
    return this.entries.map(({ name, rawBytes, compressedBytes }) => ({ name, size: rawBytes, compressed: compressedBytes }))
  }

  has(name) {
    return this.entries.some((entry) => entry.name === name)
  }

  find(name) {
    return this.entries.find((entry) => entry.name === name)
  }

  #dataStart(entry) {
    const header = Buffer.alloc(30)
    if (readSync(this.fd, header, 0, 30, entry.localOffset) !== 30) throw new ZipError('local header truncated')
    if (header.readUInt32LE(0) !== SIG_LOCAL) throw new ZipError(`bad local header for ${entry.name}`)
    const nameLen = header.readUInt16LE(26)
    const extraLen = header.readUInt16LE(28)
    return entry.localOffset + 30 + nameLen + extraLen
  }

  /** Read one entry fully into memory (small entries only). */
  read(name) {
    const entry = this.find(name)
    if (!entry) throw new ZipError(`no such entry: ${name}`)
    if (entry.rawBytes > 64 * 1024 * 1024) throw new ZipError(`entry too large to read into memory: ${name}`)
    const start = this.#dataStart(entry)
    const compressed = Buffer.alloc(entry.compressedBytes)
    if (entry.compressedBytes > 0 && readSync(this.fd, compressed, 0, compressed.length, start) !== compressed.length) {
      throw new ZipError(`entry data truncated: ${name}`)
    }
    const data = entry.method === 0 ? compressed : inflateRaw(compressed)
    if (data.length !== entry.rawBytes) throw new ZipError(`size mismatch on ${name}`)
    if (crc32(data) !== entry.crc) throw new ZipError(`CRC mismatch on ${name}`)
    return data
  }

  /** Stream one entry to `destination`, verifying CRC. */
  async extractEntry(name, destination) {
    const entry = this.find(name)
    if (!entry) throw new ZipError(`no such entry: ${name}`)
    mkdirSync(dirname(destination), { recursive: true })
    if (entry.method !== 0 && entry.method !== 8) throw new ZipError(`unsupported compression method ${entry.method}`)
    const start = this.#dataStart(entry)
    let crcState = crc32Init()
    let bytes = 0
    const verify = new Transform({
      transform(chunk, _enc, callback) {
        crcState = crc32Update(crcState, chunk)
        bytes += chunk.length
        callback(null, chunk)
      },
    })
    const reader = createReadStream(this.file, { start, end: start + entry.compressedBytes - 1, highWaterMark: 1 << 20 })
    const stages = [reader]
    if (entry.method === 8) stages.push(createInflateRaw())
    stages.push(verify, createWriteStream(destination))
    await pipeline(...stages)
    if (bytes !== entry.rawBytes) throw new ZipError(`size mismatch on ${name}`)
    if (crc32Final(crcState) !== entry.crc) throw new ZipError(`CRC mismatch on ${name}`)
    if (entry.mtime) {
      try { const t = entry.mtime.getTime() / 1000; await fsUtimes(destination, t) } catch { /* best effort */ }
    }
  }
}

async function fsUtimes(path, seconds) {
  const { utimes } = await import('node:fs/promises')
  await utimes(path, seconds, seconds)
}

function inflateRaw(buffer) {
  return inflateRawSync(buffer)
}

function dosToDate(time, day) {
  const seconds = (time & 0x1f) * 2
  const minutes = (time >> 5) & 0x3f
  const hours = (time >> 11) & 0x1f
  const date = day & 0x1f
  const month = ((day >> 5) & 0x0f) - 1
  const year = ((day >> 9) & 0x7f) + 1980
  return new Date(year, month, date, hours, minutes, seconds)
}

export function openZip(file) {
  if (!existsSync(file)) throw new ZipError(`zip not found: ${file}`)
  return new ZipReader(file)
}
