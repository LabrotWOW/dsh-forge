/**
 * Export destination tests.
 *
 * A person who presses "Export" should find the archive in their downloads
 * folder, not in a hidden state directory; the setting must still be able to
 * override that on any machine.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm, mkdir } from 'node:fs/promises'
import { resolveDownloadsDir } from '../lib/fsutil.js'
import { Builds } from '../lib/builds.js'

const makeBuilds = (settings = {}) => {
  const registry = { root: join(tmpdir(), 'forge-test-root'), settings: { exportDir: '', ...settings } }
  return new Builds({ registry, jobs: null, logger: null, config: {} })
}

test('default export folder is the downloads folder', () => {
  const dir = resolveDownloadsDir({ USERPROFILE: 'C:\\definitely-missing-home', HOME: '' })
  assert.equal(basename(dir), 'Downloads')
  assert.ok(dir.includes('definitely-missing-home'))
})

test('existing localised downloads folder wins', async () => {
  const root = await mkdtemp(join(tmpdir(), 'forge-downloads-'))
  const downloads = join(root, 'Загрузки')
  await mkdir(downloads, { recursive: true })
  try {
    assert.equal(resolveDownloadsDir({ USERPROFILE: root, HOME: '' }), downloads)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('XDG_DOWNLOAD_DIR overrides the home guess', async () => {
  const root = await mkdtemp(join(tmpdir(), 'forge-xdg-'))
  await mkdir(join(root, 'dl'), { recursive: true })
  try {
    assert.equal(resolveDownloadsDir({ XDG_DOWNLOAD_DIR: join(root, 'dl'), USERPROFILE: root }), join(root, 'dl'))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('builds exports to downloads by default', () => {
  const builds = makeBuilds()
  assert.equal(basename(builds.exportsDir), 'Downloads')
})

test('exportDir setting overrides the downloads folder', () => {
  const builds = makeBuilds({ exportDir: 'C:\\Users\\Public\\Forge Exports' })
  assert.equal(builds.exportsDir, 'C:\\Users\\Public\\Forge Exports')
})

test('blank exportDir falls back to downloads', () => {
  const builds = makeBuilds({ exportDir: '   ' })
  assert.equal(basename(builds.exportsDir), 'Downloads')
})
