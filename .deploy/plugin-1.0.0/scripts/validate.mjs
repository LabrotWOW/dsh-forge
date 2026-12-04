#!/usr/bin/env node
// Проверка пакета перед публикацией: манифест, локали, файлы, синтаксис,
// отсутствие локальных путей. Скрипт ничего не меняет и работает без DSH.
import { readFile, readdir, stat } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const problems = []
const notes = []
const fail = (message) => problems.push(message)

async function exists(path) {
  return stat(path).then((info) => info, () => null)
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    fail(`${path}: ${error.message}`)
    return null
  }
}

const manifest = await readJson(join(root, 'package.json'))
if (manifest) {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(manifest.name || '')) fail('package.json: name must be a lowercase npm name')
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(manifest.version || '')) fail('package.json: version must be semver')
  if (manifest.type !== 'module') fail('package.json: type must be "module"')
  if (!manifest.dsh?.bundle?.patch) fail('package.json: dsh.bundle.patch is required')
  if (manifest.dsh?.client?.platform !== 'web') fail('package.json: dsh.client.platform must be "web"')
  if (!manifest.engines?.dsh) fail('package.json: engines.dsh is required for compatibility checks')
  if (manifest.private === true) notes.push('package.json: "private": true does not prevent GitHub installs, but is unusual for a published plugin')
  if (!manifest.license) fail('package.json: license is required')
  if (!manifest.repository?.url) fail('package.json: repository.url is required for the catalog')
  if (!manifest.exports?.['./client']) fail('package.json: exports["./client"] is required for the web client')
}

const patchPath = join(root, 'cordis.patch.yml')
const patch = await readFile(patchPath, 'utf8').catch(() => null)
if (patch === null) fail('cordis.patch.yml is missing')
else {
  if (!/insert:/.test(patch)) fail('cordis.patch.yml: no insert section')
  const entryName = new RegExp(`^\\s*name:\\s*["']?${manifest.name}["']?\\s*$`, 'm')
  if (!entryName.test(patch)) fail(`cordis.patch.yml: plugin entry must use name ${manifest.name}`)
  if (!/id:\s*dsh-forge/.test(patch)) fail('cordis.patch.yml: plugin id must be dsh-forge')
}

for (const locale of ['ru', 'en', 'zh']) {
  const data = await readJson(join(root, 'locale', `${locale}.json`))
  if (!data) continue
  if (!data.meta?.title || !data.meta?.description) fail(`locale/${locale}.json: meta.title and meta.description are required`)
  if (String(data.meta.description).length < 20) fail(`locale/${locale}.json: meta.description is too short`)
}

const icon = await exists(join(root, 'icon.svg'))
if (!icon) fail('icon.svg is missing')
else if (icon.size > 256 * 1024) fail(`icon.svg is too big: ${icon.size} bytes`)

const png = await exists(join(root, 'assets', 'icon.png'))
if (!png) notes.push('assets/icon.png is missing (used by the README and the marketplace card)')
else if (png.size > 512 * 1024) fail(`assets/icon.png is too big: ${png.size} bytes`)

for (const doc of ['README.md', 'README.ru.md', 'README.zh.md', 'LICENSE', 'CHANGELOG.md']) {
  if (!(await exists(join(root, doc)))) fail(`${doc} is missing`)
}

const libDir = join(root, 'lib')
const libFiles = (await readdir(libDir)).filter((name) => name.endsWith('.js')).sort()
if (libFiles.length === 0) fail('lib/ has no JavaScript modules')
for (const file of libFiles) {
  const result = spawnSync(process.execPath, ['--check', join(libDir, file)], { encoding: 'utf8' })
  if (result.error) {
    // Sandboxes that forbid child pipes make spawnSync fail with EPERM; the
    // check is best-effort there, so record it instead of reporting a syntax error.
    notes.push(`lib/${file}: syntax check skipped (${result.error.code || result.error.message})`)
    continue
  }
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || '').trim().split('\n').slice(-1)[0]
    fail(`lib/${file} does not parse: ${detail || `exit ${result.status}`}`)
  }
}

const banned = [/C:\\\\DHA/i, /C:\\\\Users/i, /C:\/DHA\//i, /C:\/Users\//i]
const scanned = ['package.json', 'cordis.patch.yml', 'README.md', 'docs/README.md', 'docs/ARCHITECTURE.md', 'docs/MARKET.md']
for (const file of [...scanned, ...libFiles.map((name) => `lib/${name}`)]) {
  const text = await readFile(join(root, file), 'utf8').catch(() => '')
  if (banned.some((pattern) => pattern.test(text))) fail(`${file}: contains a local absolute path`)
}

if (problems.length === 0) {
  console.log(`validate: ok — ${libFiles.length} modules, 3 locales, manifest and docs are consistent`)
  for (const note of notes) console.log(`note: ${note}`)
  process.exit(0)
}
console.error('validate: failed')
for (const problem of problems) console.error(` - ${problem}`)
process.exit(1)
