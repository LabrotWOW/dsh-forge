import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSnapshot, listSnapshots, restoreSnapshot, restoreSnapshotSafe, pruneSnapshots } from '../lib/snapshot.js'

async function workspace() {
  const dir = await mkdtemp(join(tmpdir(), 'forge-snapshot-'))
  await mkdir(join(dir, 'lib'), { recursive: true })
  return dir
}

async function exists(path) {
  return access(path).then(() => true, () => false)
}

test('snapshot restores edited files and removes files the AI created', async () => {
  const dir = await workspace()
  const file = join(dir, 'lib', 'app.js')
  await writeFile(file, 'original', 'utf8')

  const created = await createSnapshot(dir, { id: 'ai-1', label: 'AI edit', paths: ['lib/app.js', 'lib/new.js'] })
  assert.equal(created.files.length, 2)
  assert.deepEqual(created.files.map((entry) => entry.existed), [true, false])

  await writeFile(file, 'modified', 'utf8')
  await writeFile(join(dir, 'lib', 'new.js'), 'created by AI', 'utf8')

  const listed = await listSnapshots(dir)
  assert.equal(listed.length, 1)
  assert.equal(listed[0].id, 'ai-1')
  assert.equal(listed[0].files, 2)

  const restored = await restoreSnapshot(dir, 'ai-1')
  assert.equal(restored.restored, 1)
  assert.equal(restored.removed, 1)
  assert.equal(await readFile(file, 'utf8'), 'original')
  assert.equal(await exists(join(dir, 'lib', 'new.js')), false)
  await rm(dir, { recursive: true, force: true })
})

test('appending to an existing snapshot keeps the first bytes of every file', async () => {
  const dir = await workspace()
  const one = join(dir, 'a.txt')
  const two = join(dir, 'b.txt')
  await writeFile(one, 'first', 'utf8')
  await writeFile(two, 'second', 'utf8')

  await createSnapshot(dir, { id: 'ai-2', paths: ['a.txt'] })
  await writeFile(one, 'changed', 'utf8')
  // Второй файл меняется после того, как снимок уже существует.
  await createSnapshot(dir, { id: 'ai-2', paths: ['a.txt'], label: 'AI edit' })
  await createSnapshot(dir, { id: 'ai-2', paths: ['b.txt'] })
  await writeFile(two, 'changed too', 'utf8')

  await restoreSnapshot(dir, 'ai-2')
  assert.equal(await readFile(one, 'utf8'), 'first')
  assert.equal(await readFile(two, 'utf8'), 'second')
  await rm(dir, { recursive: true, force: true })
})

test('safe restore keeps a copy of the current state', async () => {
  const dir = await workspace()
  const file = join(dir, 'x.txt')
  await writeFile(file, 'v1', 'utf8')
  await createSnapshot(dir, { id: 'ai-3', paths: ['x.txt'] })
  await writeFile(file, 'v2', 'utf8')

  const result = await restoreSnapshotSafe(dir, 'ai-3')
  assert.equal(await readFile(file, 'utf8'), 'v1')
  assert.ok(result.safety.startsWith('pre-restore-'))
  const listed = await listSnapshots(dir)
  assert.equal(listed.length, 2, 'safety snapshot must be listed')

  await restoreSnapshot(dir, result.safety)
  assert.equal(await readFile(file, 'utf8'), 'v2', 'safety copy returns pre-restore state')
  await rm(dir, { recursive: true, force: true })
})

test('prune keeps the newest snapshots only', async () => {
  const dir = await workspace()
  const file = join(dir, 'x.txt')
  await writeFile(file, 'x', 'utf8')
  for (const id of ['snap-1', 'snap-2', 'snap-3']) {
    await createSnapshot(dir, { id, paths: ['x.txt'] })
    // Разные даты, иначе порядок недетерминирован.
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  const pruned = await pruneSnapshots(dir, 2)
  assert.equal(pruned.removed.length, 1)
  assert.equal((await listSnapshots(dir)).length, 2)
  await rm(dir, { recursive: true, force: true })
})

test('snapshot rejects paths outside the build and bad ids', async () => {
  const dir = await workspace()
  await assert.rejects(() => createSnapshot(dir, { id: '../escape', paths: ['a'] }), /идентификатор/i)
  await assert.rejects(() => createSnapshot(dir, { id: 'ai-4', paths: ['../outside.txt'] }), /вне сборки/i)
  await rm(dir, { recursive: true, force: true })
})
