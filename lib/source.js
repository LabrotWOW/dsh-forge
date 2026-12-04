/**
 * Installation discovery and framework copying.
 *
 * A Forge build is a self-contained Electron app: the stock framework files
 * (exe, dlls, paks, locales), a `resources/runtime` tree (Node + pnpm) and an
 * unpacked `resources/app` that can be edited freely. This module finds the
 * installation to copy from and materializes the immutable part of a build.
 */
import { readdir, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { copyTree, humanBytes, pathExists, readJson, sizeOfTree, toPosix } from './fsutil.js'
import { scanInstallation } from './catalog.js'

export const HOST_EXE_NAMES = ['DeepSeek Harness.exe', 'DeepSeek Harness Beta.exe', 'electron.exe']

const SKIP_RESOURCES = new Set(['app.asar', 'app', 'app-update.yml', 'default_app.asar'])

/** True for resource names that must never be copied from the source install. */
export function skipSourceResource(name) {
  if (SKIP_RESOURCES.has(name)) return true
  if (/^app\.asar\.backup/i.test(name)) return true
  if (/^app-update\.yml$/i.test(name)) return true
  if (/^elevate\.exe$/i.test(name)) return true
  return false
}

function candidates(config = {}) {
  const list = []
  if (config.installPath) list.push({ dir: config.installPath, origin: 'config' })
  if (process.env.DSH_FORGE_INSTALL) list.push({ dir: process.env.DSH_FORGE_INSTALL, origin: 'env' })
  if (process.resourcesPath) list.push({ dir: process.resourcesPath, origin: 'resourcesPath' })
  if (process.execPath && !/node(\.exe)?$/i.test(process.execPath)) {
    list.push({ dir: join(dirname(process.execPath), 'resources'), origin: 'execPath' })
  }
  const local = process.env.LOCALAPPDATA
  if (local) {
    list.push({ dir: join(local, 'Programs', 'DeepSeek Harness', 'resources'), origin: 'localappdata' })
    list.push({ dir: join(local, 'Programs', 'dsh', 'resources'), origin: 'localappdata' })
  }
  if (process.env.ProgramFiles) {
    list.push({ dir: join(process.env.ProgramFiles, 'DeepSeek Harness', 'resources'), origin: 'programfiles' })
  }
  const home = homedir()
  list.push({ dir: join(home, 'AppData', 'Local', 'Programs', 'DeepSeek Harness', 'resources'), origin: 'homedir' })
  return list
}

/**
 * Locate a usable DSH installation.
 * @param {{ installPath?: string }} config
 * @returns {Promise<{ok: boolean, root?: string, resourcesDir?: string, exeName?: string, version?: string, origin?: string, error?: string, checked: Array<{dir: string, origin: string, status: string}>}>}
 */
export async function detectInstallation(config = {}) {
  const checked = []
  // A build is an Electron app assembled from Windows framework files, so the
  // engine only runs on Windows. Everything else (panel, catalog, settings,
  // library) keeps working; only creation explains the limit.
  if (process.platform !== 'win32') {
    return {
      ok: false,
      code: 'PLATFORM_UNSUPPORTED',
      error: `Forge builds need DSH Desktop on Windows x64; this machine runs ${process.platform}. The panel, the catalog and the library still work.`,
      checked,
    }
  }
  for (const candidate of candidates(config)) {
    const dir = candidate.dir
    if (!dir) continue
    if (!existsSync(dir)) {
      checked.push({ dir, origin: candidate.origin, status: 'missing' })
      continue
    }
    const hasAsar = existsSync(join(dir, 'app.asar'))
    const hasApp = existsSync(join(dir, 'app', 'package.json'))
    if (!hasAsar && !hasApp) {
      checked.push({ dir, origin: candidate.origin, status: 'no-app' })
      continue
    }
    const root = dirname(dir)
    const exeName = await findHostExe(root)
    if (!exeName) {
      checked.push({ dir, origin: candidate.origin, status: 'no-exe' })
      continue
    }
    const scan = await scanInstallation(dir)
    checked.push({ dir, origin: candidate.origin, status: 'ok' })
    return {
      ok: true,
      root,
      resourcesDir: dir,
      exeName,
      version: scan.version,
      layout: scan.layout,
      origin: candidate.origin,
      checked,
    }
  }
  return {
    ok: false,
    checked,
    error: 'Не найдена установка DeepSeek Harness. Укажите папку установки в настройках Forge.',
  }
}

async function findHostExe(root) {
  for (const name of HOST_EXE_NAMES) {
    if (existsSync(join(root, name))) return name
  }
  const entries = await readdir(root).catch(() => [])
  return entries.find((name) => /\.exe$/i.test(name) && !/^(elevate|uninstall)/i.test(name)) || null
}

/** Framework files of the source installation with sizes (for a progress estimate). */
export async function describeInstallation(source) {
  const rootInfo = await sizeOfTreeFiles(source.root, (rel) => {
    if (rel.startsWith('resources/')) {
      const rest = rel.slice('resources/'.length)
      const top = rest.split('/')[0]
      return !skipSourceResource(top)
    }
    return true
  })
  const appSize = await sizeOfTree(join(source.resourcesDir, 'app'))
  return {
    root: toPosix(source.root),
    exeName: source.exeName,
    version: source.version,
    files: rootInfo.files,
    bytes: rootInfo.bytes,
    appBytes: appSize.bytes,
    appFiles: appSize.files,
    totalHuman: humanBytes(rootInfo.bytes + appSize.bytes),
  }
}

async function sizeOfTreeFiles(root, filter) {
  const stack = ['']
  let files = 0
  let bytes = 0
  while (stack.length > 0) {
    const rel = stack.pop()
    const abs = join(root, rel)
    const entries = await readdir(abs, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name
      if (filter && !filter(childRel)) continue
      if (entry.isDirectory()) stack.push(childRel)
      else if (entry.isFile()) {
        files += 1
        try { bytes += (await stat(join(root, childRel))).size } catch { /* raced */ }
      }
    }
  }
  return { files, bytes }
}

/**
 * Copy the framework (everything outside `resources/`) and `resources/runtime`
 * into a build root, renaming the host executable.
 */
export async function copyFramework(source, destination, options = {}) {
  const {
    hardlink = true,
    onProgress,
    concurrency = 8,
    exeTarget = null,
  } = options
  const progress = (stage) => (state) => onProgress?.({ ...state, stage })
  const rootStats = await copyTree(source.root, destination, {
    hardlink,
    concurrency,
    skipIdentical: true,
    onProgress: progress('framework'),
    filter: (rel) => {
      if (rel === 'resources' || rel.startsWith('resources/')) return false
      if (/^app-update\.yml$/i.test(rel)) return false
      if (exeTarget && rel === source.exeName) return false
      return true
    },
  })
  let exePath = join(destination, source.exeName)
  if (exeTarget && exeTarget !== source.exeName) {
    const target = join(destination, exeTarget)
    await copyFileMaybeHardlink(join(source.root, source.exeName), target, hardlink)
    exePath = target
  }
  const runtimeSource = join(source.resourcesDir, 'runtime')
  let runtimeStats = { files: 0, bytes: 0 }
  if (await pathExists(runtimeSource)) {
    runtimeStats = await copyTree(runtimeSource, join(destination, 'resources', 'runtime'), {
      hardlink,
      concurrency,
      skipIdentical: true,
      onProgress: progress('runtime'),
    })
  }
  return {
    exePath,
    files: rootStats.files + runtimeStats.files,
    bytes: rootStats.bytes + runtimeStats.bytes,
    errors: [...rootStats.errors, ...runtimeStats.errors],
  }
}

async function copyFileMaybeHardlink(source, target, hardlink) {
  const { copyFile, link, mkdir } = await import('node:fs/promises')
  await mkdir(dirname(target), { recursive: true })
  if (hardlink) {
    try {
      await link(source, target)
      return
    } catch { /* fall through */ }
  }
  await copyFile(source, target)
}

/** Read `package.json` of the desktop shell from an `app` directory or from `app.asar`. */
async function readShellManifest(source) {
  const fromDir = await readJson(join(source.resourcesDir, 'app', 'package.json'), null)
  if (fromDir) return fromDir
  const asarPath = join(source.resourcesDir, 'app.asar')
  if (!existsSync(asarPath)) return null
  try {
    const { openAsar } = await import('./asar.js')
    const archive = openAsar(asarPath)
    try {
      return JSON.parse(archive.read('package.json').toString('utf8'))
    } finally {
      archive.close()
    }
  } catch {
    return null
  }
}

/** Metadata describing a source install, stored inside each build for provenance. */
export async function sourceFingerprint(source) {
  const appPkg = await readShellManifest(source)
  return {
    root: toPosix(source.root),
    resourcesDir: toPosix(source.resourcesDir),
    exeName: source.exeName,
    version: source.version || appPkg?.version || '',
    appName: appPkg?.name || '',
    appVersion: appPkg?.version || '',
    layout: source.layout,
    fingerprintAt: new Date().toISOString(),
  }
}

/** Write a launcher that is safe to double-click and keeps DSH_HOME inside the build. */
export async function writeLauncher(buildDir, { exeName, buildId, port }) {
  const cmd = [
    '@echo off',
    'setlocal',
    `set "DSH_HOME=%~dp0data"`,
    `set "DSH_FORGE_BUILD=${buildId}"`,
    `set "DSH_PROFILE=desktop"`,
    'set "ELECTRON_RUN_AS_NODE="',
    'set "ELECTRON_NO_ATTACH_CONSOLE="',
    port ? `set "DSH_FORGE_PORT=${port}"` : 'rem port auto',
    `start "" "%~dp0${exeName}"`,
    'endlocal',
    '',
  ].join('\r\n')
  await writeFile(join(buildDir, 'launch-forge.cmd'), cmd, 'utf8')
  const ps1 = [
    '# DSH Forge launcher (PowerShell)',
    `$root = Split-Path -Parent $MyInvocation.MyCommand.Path`,
    `$env:DSH_HOME = Join-Path $root 'data'`,
    `$env:DSH_FORGE_BUILD = '${buildId}'`,
    `$env:DSH_PROFILE = 'desktop'`,
    // DSH runs its own subprocesses with ELECTRON_RUN_AS_NODE=1; a build
    // started from such a shell would boot as a Node script and exit silently.
    `Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue`,
    `Remove-Item Env:ELECTRON_NO_ATTACH_CONSOLE -ErrorAction SilentlyContinue`,
    port ? `$env:DSH_FORGE_PORT = '${port}'` : '',
    `Start-Process -FilePath (Join-Path $root '${exeName}') -WorkingDirectory $root`,
    '',
  ].filter(Boolean).join('\r\n')
  await writeFile(join(buildDir, 'launch-forge.ps1'), ps1, 'utf8')
  return { cmd: join(buildDir, 'launch-forge.cmd'), ps1: join(buildDir, 'launch-forge.ps1') }
}

export function exeNameFor(slug, base = 'DeepSeek Forge') {
  const clean = String(slug || 'build').replace(/[^a-zA-Z0-9-_]/g, '-')
  return `${base} ${clean}.exe`
}

export { basename }
