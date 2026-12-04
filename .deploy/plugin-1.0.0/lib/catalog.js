/**
 * Read-only inspection of a DSH installation and of the profile a build will use.
 *
 * The catalog is what the Forge UI shows on the "Что внутри" tab and what the
 * coding agent reads from `catalog.json` before touching a build: the DSH
 * version, bundled plugins, plugin roster of the seed profile, tool packages and
 * the slot catalogue with the ids already taken in the sidebar/main panels.
 */
import { readdir, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { AsarArchive, isAsarArchive } from './asar.js'
import { readJson, pathExists, toPosix } from './fsutil.js'

export const SLOT_CATALOG = [
  { name: 'sidebar.panellist', kind: 'list', scope: 'root', purpose: 'Global sidebar icon list. Each list id addresses the matching main panel; label comes from the registration metadata.', taken: ['plugins', 'dsh-market', 'schedules', 'dsh-context', 'agent-teams-console', 'dsh-free-search', 'mcp-connector'] },
  { name: 'main', kind: 'keyed', scope: 'root', purpose: 'Central panel selected by the sidebar entry id. Reserved key "conversation" hosts the Conversation.', taken: ['conversation', 'plugins', 'dsh-context', 'dsh-free-search', 'mcp-connector', 'schedules', 'agent-teams-console', 'dsh-market'] },
  { name: 'sidebar.footer.action', kind: 'list', scope: 'root', purpose: 'Action buttons under the sidebar navigation.' },
  { name: 'sidebar.brand.mark', kind: 'single', scope: 'root', purpose: 'Brand mark in the sidebar header.' },
  { name: 'sidebar.brand.name', kind: 'single', scope: 'root', purpose: 'Brand name in the sidebar header.' },
  { name: 'shell.overlay', kind: 'list', scope: 'root', purpose: 'Full-window overlay layer (modals, command palettes).' },
  { name: 'settings.section', kind: 'list', scope: 'root', purpose: 'Settings dialog sections.' },
  { name: 'settings.section.icon', kind: 'keyed', scope: 'root', purpose: 'Icon for a settings section.' },
  { name: 'settings.trigger', kind: 'list', scope: 'root', purpose: 'Extra settings entry points.' },
  { name: 'conversation.composer.bar', kind: 'list', scope: 'session', purpose: 'Toolbar above the composer input.' },
  { name: 'conversation.composer.dock', kind: 'list', scope: 'session', purpose: 'Dock attached to the composer.' },
  { name: 'conversation.input.left', kind: 'list', scope: 'session', purpose: 'Left side of the composer input row.' },
  { name: 'conversation.input.right', kind: 'list', scope: 'session', purpose: 'Right side of the composer input row.' },
  { name: 'conversation.session.header.utilities', kind: 'list', scope: 'session', purpose: 'Session header actions.' },
  { name: 'conversation.message.actions', kind: 'list', scope: 'session', purpose: 'Per-message action row.' },
  { name: 'conversation.hero.actions', kind: 'list', scope: 'root', purpose: 'Actions on the empty conversation hero.' },
  { name: 'tool.call.toolview', kind: 'keyed', scope: 'session', purpose: 'Custom renderer for a tool call, keyed by wire tool name.' },
  { name: 'tool.call.inline', kind: 'keyed', scope: 'session', purpose: 'Inline renderer for a tool call.' },
  { name: 'plugins.tab', kind: 'list', scope: 'root', purpose: 'Extra tabs inside the Plugins page.' },
  { name: 'plugins.detail.section', kind: 'list', scope: 'root', purpose: 'Sections in a plugin detail page.' },
  { name: 'plugins.bundle.config', kind: 'keyed', scope: 'root', purpose: 'Config row inside a plugin card, keyed by "<package>#<row id>".' },
  { name: 'workspace.toast', kind: 'keyed', scope: 'root', purpose: 'Toast notifications, keyed by toast id.' },
  { name: 'contextMenu.content', kind: 'keyed', scope: 'session', purpose: 'Extra entries in a context menu.' },
  { name: 'terminal.overlay', kind: 'list', scope: 'session', purpose: 'Overlay above the terminal pane.' },
]

function pluginKind(name) {
  if (/^@deepseek-ai\/dsh-(tool|tools?)-/.test(name)) return 'tool'
  if (/^@deepseek-ai\//.test(name)) return 'bundled'
  return 'third-party'
}

export async function readProfilePlugins(profileDir) {
  const pkg = await readJson(join(profileDir, 'package.json'), null)
  if (!pkg) return []
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
  const bundles = new Set((pkg.dsh?.profile?.bundles || []).map((value) => String(value)))
  const result = []
  for (const [name, spec] of Object.entries(deps)) {
    result.push({
      name,
      version: String(spec || '').replace(/^(link:|file:|workspace:)/, ''),
      spec: String(spec || ''),
      kind: pluginKind(name),
      enabled: bundles.size === 0 ? true : bundles.has(name),
      install: /^link:/.test(String(spec)) ? 'link' : /^file:/.test(String(spec)) ? 'file' : 'registry',
    })
  }
  result.sort((a, b) => a.name.localeCompare(b.name))
  return result
}

/** Enumerate package names under a node_modules directory (scope-aware, one level). */
async function listPackages(nodeModules) {
  if (!(await pathExists(nodeModules))) return []
  const out = []
  const entries = await readdir(nodeModules, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
    if (entry.name.startsWith('.')) continue
    if (entry.name.startsWith('@')) {
      const scopeDir = join(nodeModules, entry.name)
      const scoped = await readdir(scopeDir, { withFileTypes: true }).catch(() => [])
      for (const child of scoped) {
        if (!child.isDirectory() && !child.isSymbolicLink()) continue
        out.push(`${entry.name}/${child.name}`)
      }
    } else {
      out.push(entry.name)
    }
  }
  return out.sort()
}

async function listPackagesInAsar(asar, prefix) {
  const names = new Set()
  const baseDepth = prefix.split('/').filter(Boolean).length
  for (const entry of asar.walk(prefix)) {
    if (!entry.path.endsWith('/package.json')) continue
    const parts = entry.path.split('/')
    if (parts.length === baseDepth + 3 && parts[baseDepth].startsWith('@')) {
      names.add(`${parts[baseDepth]}/${parts[baseDepth + 1]}`)
    } else if (parts.length === baseDepth + 2) {
      names.add(parts[baseDepth])
    }
  }
  return [...names].sort()
}

async function readPackageJson(pkgPath) {
  try {
    return JSON.parse(await readFile(pkgPath, 'utf8'))
  } catch {
    return null
  }
}

export async function scanNodeModulesPackages(nodeModules) {
  const names = await listPackages(nodeModules)
  const plugins = []
  for (const name of names) {
    if (!/dsh|deepseek|llm|cordis|schemastery/i.test(name)) continue
    const pkg = await readPackageJson(join(nodeModules, name, 'package.json'))
    if (!pkg) continue
    plugins.push({
      name,
      version: pkg.version || '',
      title: pkg.dsh?.meta?.title || pkg.displayName || '',
      description: pkg.dsh?.meta?.description || pkg.description || '',
      hasBundle: Boolean(pkg.dsh?.bundle?.patch),
      hasClient: Boolean(pkg.dsh?.client),
      kind: pluginKind(name),
    })
  }
  return plugins
}

/**
 * Scan an installation `resources` directory.
 * @param {string} resourcesDir path ending in .../resources
 */
export async function scanInstallation(resourcesDir) {
  const asarPath = join(resourcesDir, 'app.asar')
  const appDir = join(resourcesDir, 'app')
  const dshDir = join(appDir, 'dsh')
  const result = {
    resourcesDir,
    layout: existsSync(appDir) ? 'app-dir' : 'app-asar',
    version: '',
    appPackageName: '',
    nodeVersion: '',
    pnpmVersion: '',
    release: null,
    bundled: [],
    errors: [],
  }
  let appPkg = null
  if (result.layout === 'app-dir') {
    appPkg = await readPackageJson(join(appDir, 'package.json'))
    const dshPkg = await readPackageJson(join(dshDir, 'package.json'))
    if (dshPkg) result.version = dshPkg.version || ''
    const runtime = await readJson(join(dshDir, 'desktop-runtime.json'), null)
    if (runtime) {
      result.release = runtime.release || null
      result.nodeVersion = runtime.release?.nodeVersion || ''
      result.pnpmVersion = runtime.release?.pnpmVersion || ''
    }
    result.bundled = await scanNodeModulesPackages(join(dshDir, 'node_modules'))
  } else if (existsSync(asarPath) && isAsarArchive(asarPath)) {
    const asar = new AsarArchive(asarPath)
    try {
      try {
        appPkg = JSON.parse(asar.read('package.json').toString('utf8'))
      } catch { /* ignore */ }
      try {
        const dshPkg = JSON.parse(asar.read('dsh/package.json').toString('utf8'))
        result.version = dshPkg.version || ''
      } catch { /* ignore */ }
      try {
        const runtime = JSON.parse(asar.read('dsh/desktop-runtime.json').toString('utf8'))
        result.release = runtime.release || null
        result.nodeVersion = runtime.release?.nodeVersion || ''
        result.pnpmVersion = runtime.release?.pnpmVersion || ''
      } catch { /* ignore */ }
      const names = await listPackagesInAsar(asar, 'dsh/node_modules')
      for (const name of names) {
        if (!/dsh|deepseek|llm|cordis|schemastery/i.test(name)) continue
        try {
          const pkg = JSON.parse(asar.read(`dsh/node_modules/${name}/package.json`).toString('utf8'))
          result.bundled.push({
            name,
            version: pkg.version || '',
            title: pkg.dsh?.meta?.title || pkg.displayName || '',
            description: pkg.dsh?.meta?.description || pkg.description || '',
            hasBundle: Boolean(pkg.dsh?.bundle?.patch),
            hasClient: Boolean(pkg.dsh?.client),
            kind: pluginKind(name),
          })
        } catch { /* unreadable package */ }
      }
    } finally {
      asar.close()
    }
  } else {
    result.errors.push('в resources нет ни app/, ни app.asar')
  }
  result.appPackageName = appPkg?.name || ''
  if (!result.version && appPkg?.version) result.version = appPkg.version
  const tools = new Set()
  for (const plugin of result.bundled) {
    const match = /^(@deepseek-ai\/)?dsh-tools?-(.+)$/.exec(plugin.name)
    if (match) tools.add(match[2].replace(/-/g, '_'))
  }
  result.tools = [...tools].sort()
  return result
}

/** Summarize a profile directory the way a seeded build will see it. */
export async function scanProfile(profileDir) {
  const plugins = await readProfilePlugins(profileDir)
  let patchBytes = 0
  try {
    patchBytes = (await readFile(join(profileDir, 'cordis.patch.yml'))).length
  } catch { /* no patch file */ }
  return {
    profileDir: toPosix(profileDir),
    exists: await pathExists(profileDir),
    plugins,
    patchBytes,
    hasNodeModules: await pathExists(join(profileDir, 'node_modules')),
    hasLock: await pathExists(join(profileDir, 'lock')),
  }
}

/** Build the catalog object the UI and the agent both consume. */
export async function buildCatalog({ installation, profileDir, seedProfileDir }) {
  const plugins = await scanProfile(profileDir)
  return {
    schemaVersion: 2,
    generatedAt: new Date().toISOString(),
    installation: {
      resourcesDir: toPosix(installation.resourcesDir || ''),
      layout: installation.layout,
      version: installation.version,
      appPackageName: installation.appPackageName,
      nodeVersion: installation.nodeVersion,
      pnpmVersion: installation.pnpmVersion,
      release: installation.release,
      errors: installation.errors,
    },
    bundled: installation.bundled,
    tools: installation.tools || [],
    profile: plugins,
    seedProfile: seedProfileDir ? await scanProfile(seedProfileDir) : null,
    slots: SLOT_CATALOG,
    notes: [
      'sidebar.panellist: lazy registration is fine, but a registered id must match a main key to open a panel.',
      'main: keyed slot; only the reserved "conversation" key receives a Session binding.',
      'Every registration should be wrapped in ctx.slots.inject(slotName, () => ...) so it survives slot rebuilds.',
    ],
  }
}

export async function findDshVersionFromPackage(pkgFile) {
  const pkg = await readJson(pkgFile, null)
  return typeof pkg?.version === 'string' ? pkg.version : null
}

/** Human-readable one-liner about an installation source (used by the UI and tools). */
export function describeInstallation(source) {
  const scan = source?.scan || {}
  const parts = []
  const where = source?.root ? toPosix(source.root) : 'неизвестная папка'
  parts.push(`${source?.origin === 'forge' ? 'сборка Forge' : 'установка DSH'}: ${where}`)
  if (scan.version) parts.push(`DSH ${scan.version}`)
  if (source?.version && source.version !== scan.version) parts.push(`оболочка ${source.version}`)
  parts.push(scan.layout === 'app-dir' ? 'app/ распакован' : 'app.asar')
  if (scan.nodeVersion) parts.push(`node ${scan.nodeVersion}`)
  if (scan.pnpmVersion) parts.push(`pnpm ${scan.pnpmVersion}`)
  if (scan.bundled?.length) parts.push(`${scan.bundled.length} встроенных пакетов`)
  if (scan.errors?.length) parts.push(`ошибки: ${scan.errors.join('; ')}`)
  return parts.join(', ')
}
