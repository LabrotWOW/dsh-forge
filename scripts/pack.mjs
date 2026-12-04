#!/usr/bin/env node
// Собирает папку релиза так, как её увидит пользователь: только то, что попадает
// в пакет (поле "files" в package.json + обязательные файлы репозитория).
// Ничего не публикует. Результат: .deploy/plugin-<version>/
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const target = join(root, '.deploy', `plugin-${manifest.version}`)

const included = [
  'package.json',
  'cordis.patch.yml',
  'icon.svg',
  'screenshots.json',
  'README.md',
  'README.ru.md',
  'README.zh.md',
  'LICENSE',
  'CHANGELOG.md',
  'lib',
  'locale',
  'assets',
  'docs',
  'scripts'
]

await rm(target, { recursive: true, force: true })
await mkdir(target, { recursive: true })

async function copy(relative) {
  const from = join(root, relative)
  const info = await stat(from).catch(() => null)
  if (!info) throw new Error(`missing file: ${relative}`)
  if (info.isDirectory()) {
    await mkdir(join(target, relative), { recursive: true })
    for (const entry of await readdir(from)) {
      if (entry.startsWith('.')) continue
      await copy(join(relative, entry))
    }
    return
  }
  await cp(from, join(target, relative))
}

for (const entry of included) await copy(entry)

const files = []
async function walk(relative) {
  const info = await stat(join(target, relative))
  if (!info.isDirectory()) {
    files.push(relative)
    return
  }
  for (const entry of await readdir(join(target, relative))) {
    await walk(relative ? join(relative, entry) : entry)
  }
}
await walk('')

let total = 0
for (const file of files) total += (await stat(join(target, file))).size
files.sort()
await writeFile(
  join(root, '.deploy', `plugin-${manifest.version}.manifest.json`),
  `${JSON.stringify({ name: manifest.name, version: manifest.version, files, bytes: total }, null, 2)}\n`
)

console.log(`packed ${files.length} files, ${(total / 1024).toFixed(1)} KiB -> ${target}`)
