// Снимки файлов сборки: страховка перед правками ИИ и ручными изменениями.
// Снимок живёт внутри сборки (.forge/snapshots/<id>), поэтому переезжает вместе
// с ней и не зависит от плагина. Формат простой: manifest.json + копии файлов.

import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'

const STAMP = /[:.]/g
export const SNAPSHOT_ROOT = '.forge/snapshots'

export class SnapshotError extends Error {
  constructor(message, code = 'ESNAPSHOT') {
    super(message)
    this.name = 'SnapshotError'
    this.code = code
  }
}

export function snapshotsDir(buildDir) {
  return join(resolve(buildDir), '.forge', 'snapshots')
}

export function newSnapshotId(prefix = 'snap') {
  return `${prefix}-${new Date().toISOString().replace(STAMP, '-')}`
}

function normalizePath(buildDir, value) {
  const absolute = resolve(buildDir, String(value || ''))
  const rel = relative(resolve(buildDir), absolute)
  if (!rel || rel.startsWith('..') || resolve(buildDir, rel) !== absolute) {
    throw new SnapshotError('Путь вне сборки', 'PATH_ESCAPE')
  }
  return rel.replace(/\\/g, '/')
}

async function writeManifest(dir, manifest) {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
}

async function readManifest(buildDir, id) {
  const dir = join(snapshotsDir(buildDir), id)
  let raw
  try {
    raw = await readFile(join(dir, 'manifest.json'), 'utf8')
  } catch {
    throw new SnapshotError(`Снимок ${id} не найден`, 'ENOENT')
  }
  let manifest
  try {
    manifest = JSON.parse(raw)
  } catch {
    throw new SnapshotError(`Манифест снимка ${id} повреждён`, 'EBADMANIFEST')
  }
  if (!manifest || manifest.format !== 'dsh.forge.snapshot') {
    throw new SnapshotError(`Неизвестный формат снимка ${id}`, 'EBADMANIFEST')
  }
  return { dir, manifest }
}

/**
 * Создаёт снимок перечисленных файлов. Для каждого файла запоминается, был ли он
 * на диске: при откате новые файлы удаляются, изменённые возвращаются к прежним
 * байтам. Повторный вызов с тем же id дописывает файлы в существующий снимок.
 */
export async function createSnapshot(buildDir, { id = newSnapshotId(), label = 'manual', paths = [] } = {}) {
  const root = resolve(buildDir)
  if (!/^[a-z0-9][a-z0-9._-]{0,80}$/i.test(String(id))) {
    throw new SnapshotError(`Недопустимый идентификатор снимка: ${id}`, 'EBADID')
  }
  const dir = join(snapshotsDir(root), id)
  const known = new Set()
  let manifest = { format: 'dsh.forge.snapshot', version: 1, id, label, createdAt: new Date().toISOString(), files: [] }
  try {
    const existing = await readManifest(root, id)
    manifest = existing.manifest
    for (const entry of manifest.files) known.add(entry.path)
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ESNAPSHOT') throw error
  }
  await mkdir(join(dir, 'files'), { recursive: true })

  for (const value of paths) {
    const rel = normalizePath(root, value)
    if (known.has(rel)) continue
    const absolute = join(root, rel)
    const info = await stat(absolute).catch(() => null)
    const entry = { path: rel, existed: Boolean(info?.isFile()), bytes: info?.isFile() ? info.size : 0 }
    if (entry.existed) {
      const destination = join(dir, 'files', rel)
      await mkdir(dirname(destination), { recursive: true })
      await copyFile(absolute, destination)
    }
    manifest.files.push(entry)
    known.add(rel)
  }
  manifest.updatedAt = new Date().toISOString()
  await writeManifest(dir, manifest)
  return manifest
}

export async function listSnapshots(buildDir) {
  const root = snapshotsDir(buildDir)
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  const snapshots = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const { manifest } = await readManifest(buildDir, entry.name)
      snapshots.push({
        id: manifest.id,
        label: manifest.label,
        createdAt: manifest.createdAt,
        updatedAt: manifest.updatedAt || manifest.createdAt,
        files: manifest.files.length,
        bytes: manifest.files.reduce((sum, file) => sum + (file.bytes || 0), 0),
      })
    } catch {
      /* повреждённый снимок не должен прятать остальные */
    }
  }
  return snapshots.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
}

/** Возвращает все файлы снимка к сохранённым байтам (или удаляет новые). */
export async function restoreSnapshot(buildDir, id) {
  const root = resolve(buildDir)
  const { dir, manifest } = await readManifest(root, id)
  let restored = 0
  let removed = 0
  const failed = []
  for (const entry of manifest.files) {
    const target = join(root, entry.path)
    try {
      if (entry.existed) {
        await mkdir(dirname(target), { recursive: true })
        await copyFile(join(dir, 'files', entry.path), target)
        restored += 1
      } else {
        await rm(target, { force: true })
        removed += 1
      }
    } catch (error) {
      failed.push({ path: entry.path, message: error.message })
    }
  }
  return { id, restored, removed, failed, files: manifest.files.length }
}

/** Оставляет только последние `keep` снимков (минимум один). */
export async function pruneSnapshots(buildDir, keep = 10) {
  const limit = Math.max(1, Number(keep) || 1)
  const snapshots = await listSnapshots(buildDir)
  const victims = snapshots.slice(limit)
  for (const victim of victims) {
    await rm(join(snapshotsDir(buildDir), victim.id), { recursive: true, force: true }).catch(() => {})
  }
  return { removed: victims.map((victim) => victim.id), kept: snapshots.slice(0, limit).map((snapshot) => snapshot.id) }
}

/**
 * Безопасный откат: сначала снимает текущее состояние тех же файлов, потом
 * восстанавливает снимок. Если откат сделан по ошибке, есть куда вернуться.
 */
export async function restoreSnapshotSafe(buildDir, id) {
  const { manifest } = await readManifest(buildDir, id)
  const paths = manifest.files.map((file) => file.path)
  const safety = await createSnapshot(buildDir, { id: newSnapshotId('pre-restore'), label: `before restore ${id}`, paths })
  const result = await restoreSnapshot(buildDir, id)
  return { ...result, safety: safety.id }
}

