import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { runTool, ToolError, resolveInside } from '../lib/tools-run.js'
import { buildSystemPrompt, buildUserPrompt, AGENT_TOOLS } from '../lib/prompt.js'

async function withSandbox(fn) {
  const root = await mkdtemp(join(tmpdir(), 'forge-test-'))
  try {
    await fn(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('resolveInside blocks paths outside the build', () => {
  const root = join(tmpdir(), 'forge-root')
  assert.equal(resolveInside(root, 'a/b.txt'), join(root, 'a', 'b.txt'))
  assert.throws(() => resolveInside(root, '../escape.txt'), ToolError)
  assert.throws(() => resolveInside(root, 'a/../../escape.txt'), ToolError)
})

test('write/read/edit/find round trip', async () => {
  await withSandbox(async (root) => {
    await runTool({ buildDir: root, name: 'write_file', args: { path: 'src/app.js', content: 'const value = 1\nconsole.log(value)\n' } })
    const read = await runTool({ buildDir: root, name: 'read_file', args: { path: 'src/app.js' } })
    assert.match(read, /const value = 1/)
    assert.match(read, /^# src\/app\.js \(3 строк/m)

    const edited = await runTool({ buildDir: root, name: 'edit_file', args: { path: 'src/app.js', old_text: 'const value = 1', new_text: 'const value = 42' } })
    assert.match(edited, /Изменён src\/app\.js/)
    assert.match(await readFile(join(root, 'src', 'app.js'), 'utf8'), /value = 42/)

    const found = await runTool({ buildDir: root, name: 'find_text', args: { query: 'value' } })
    assert.match(found, /src\/app\.js:1/)
  })
})

test('edit_file rejects ambiguous fragments', async () => {
  await withSandbox(async (root) => {
    await writeFile(join(root, 'a.txt'), 'same\nsame\n')
    await assert.rejects(
      runTool({ buildDir: root, name: 'edit_file', args: { path: 'a.txt', old_text: 'same', new_text: 'other' } }),
      /встречается 2/,
    )
    await runTool({ buildDir: root, name: 'edit_file', args: { path: 'a.txt', old_text: 'same', new_text: 'other', replace_all: true } })
    assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'other\nother\n')
  })
})

test('list_files hides node_modules contents but shows the folder', async () => {
  await withSandbox(async (root) => {
    await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(join(root, 'node_modules', 'pkg', 'index.js'), '')
    await writeFile(join(root, 'app.js'), '')
    const listing = await runTool({ buildDir: root, name: 'list_files', args: {} })
    assert.match(listing, /node_modules\//)
    assert.doesNotMatch(listing, /node_modules\/pkg\/index\.js/)
    assert.match(listing, /app\.js/)
  })
})

test('run_command executes inside the build directory', async () => {
  await withSandbox(async (root) => {
    await writeFile(join(root, 'marker.txt'), 'hello-forge')
    const result = await runTool({ buildDir: root, name: 'run_command', args: { command: 'type marker.txt', timeout_ms: 30000 } })
    assert.match(result, /hello-forge/)
    assert.match(result, /exit code: 0/)
  })
})

test('unknown tool is rejected', async () => {
  await assert.rejects(runTool({ buildDir: tmpdir(), name: 'rm_rf', args: {} }), /Неизвестный инструмент/)
})

test('system prompt names the build and its key paths', () => {
  const prompt = buildSystemPrompt({ build: { name: 'Моя тема', version: '0.2.2-rc.5' } })
  assert.match(prompt, /Моя тема/)
  assert.match(prompt, /resources\/app\/package\.json/)
  assert.match(prompt, /app\.asar/)
  assert.match(buildUserPrompt({ hint: 'theme', instruction: 'Сделай тёмную тему' }), /Сделай тёмную тему/)
  assert.ok(AGENT_TOOLS.some((tool) => tool.name === 'edit_file'))
})
