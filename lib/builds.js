/**
 * Build lifecycle: create, duplicate, launch, rename, delete, export, import,
 * integrity checks.
 *
 * Each build is a complete copy of the DSH installation with an unpacked
 * `resources/app`, its own `data/` (DSH_HOME), launcher scripts and a marker
 * file. Builds share nothing mutable: no environment variables, no profile, no
 * sessions, no plugins install into each other.
 */
import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { readdir, readFile, rename, stat, mkdir, copyFile } from 'node:fs/promises'
import { existsSync, openSync, appendFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { AsarArchive, isAsarArchive, openAsar } from './asar.js'
import { openZip, ZipWriter, ZipError } from './zip.js'
import {
  copyTree,
  ensureDir,
  freeSpace,
  hashTree,
  humanBytes,
  pathExists,
  readJson,
  realPathOrNull,
  removeTree,
  sizeOfTree,
  slugify,
  uniquePath,
  writeJsonAtomic,
  writeTextAtomic,
  withRetry,
  assertInside,
  toPosix,
  chmodSafe,
  resolveDownloadsDir,
} from './fsutil.js'
import { CancelError } from './jobs.js'
import {
  copyFramework,
  describeInstallation,
  detectInstallation,
  exeNameFor,
  skipSourceResource,
  sourceFingerprint,
  writeLauncher,
} from './source.js'
import { scanInstallation, scanProfile, buildCatalog } from './catalog.js'

export const BUILD_FORMAT = 'dsh.build'
export const BUILD_FORMAT_VERSION = 1
export const MARKER_FILE = 'dsh-forge-build.json'

export const BUILD_STATES = ['ready', 'building', 'exporting', 'importing', 'broken', 'removed']

export function newBuildId(name) {
  const suffix = Math.random().toString(36).slice(2, 6)
  return `${slugify(name, 'build')}-${suffix}`
}

/** ASCII-идентификатор приложения: имя папки в %APPDATA% и app.getName(). */
export function appIdFor(id) {
  const clean = String(id || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
  return `dsh-forge-${clean || 'build'}`
}

function profileDefaults() {
  // Profile directory inside a build's own DSH_HOME.
  return join('data', 'profiles', 'desktop')
}

/**
 * Environment for the build's own process.
 *
 * The DSH host runs every child process with `ELECTRON_RUN_AS_NODE=1`, and a
 * copied Electron exe inherits it: instead of opening a window it starts as a
 * Node script and exits silently. Those host markers must be stripped, and the
 * build must get its own DSH_HOME.
 */
export function launchEnvironment(build) {
  const env = {
    ...process.env,
    DSH_HOME: join(build.path, 'data'),
    DSH_PROFILE: 'desktop',
    DSH_FORGE_BUILD: build.id,
  }
  for (const key of [
    'ELECTRON_RUN_AS_NODE',
    'ELECTRON_NO_ATTACH_CONSOLE',
    'ELECTRON_ENABLE_LOGGING',
    'ELECTRON_ENABLE_STACK_DUMPING',
    'NODE_OPTIONS',
    'NODE_PATH',
    'DSH_SESSION_ID',
    'DSH_SHELL',
  ]) {
    delete env[key]
  }
  return env
}

/**
 * Docs written into every build so a coding agent (or a human) knows exactly
 * where things are and what may be touched.
 */
function agentReadme(build, source) {
  return `# ${build.name}

Это независимая сборка DeepSeek Harness, созданная DSH Forge.

## Где что лежит

| Что | Путь |
| --- | --- |
| Исполняемый файл | \`${build.exeName}\` |
| Код приложения | \`resources/app\` (распакованный asar, можно править) |
| Codex/DSH-рантайм | \`resources/app/dsh\` |
| Базовые плагины | \`resources/app/dsh/node_modules\` |
| Профиль сборки | \`${toPosix(profileDefaults())}\` |
| Домашняя папка DSH | \`data\` |
| Проект для экспериментов | \`project\` |
| Запуск | \`launch-forge.cmd\` или \`${build.exeName}\` |

## Правила для агента

1. Правь только файлы внутри этой папки сборки. Ничего за её пределами.
2. Не удаляй \`data/\` целиком: там сессии, настройки и ключи профиля.
3. Новые плагины клади в \`resources/app/dsh/node_modules/<имя>\` и добавляй их
   в \`${toPosix(profileDefaults())}/package.json\` (поле dependencies и
   \`dsh.profile.bundles\`), иначе DSH их не загрузит.
4. После правки \`package.json\` профиля версии зависимостей должны остаться
   валидными; лучше ставить \`file:\` или \`link:\` пути на локальную папку.
5. Не трогай \`resources/app-update.yml\`: сборка не должна обновляться сама.
6. Проверяй результат: \`launch-forge.cmd\` должен запустить окно без ошибок,
   а \`node_modules\` — остаться целым.
7. Перед крупной переделкой попроси Forge сделать экспорт или копию.

## Данные сборки

- id: \`${build.id}\`
- создана: ${build.createdAt}
- источник: ${source?.root || 'неизвестен'} (${source?.version || '?'})
- формат экспорта: \`.dshbuild\` (см. \`forge-context.json\`)
`
}

export class Builds {
  constructor({ registry, jobs, logger, config }) {
    this.registry = registry
    this.jobs = jobs
    this.logger = logger
    this.config = config || {}
    this.sourceCache = null
    this.launched = new Map()
  }

  get settings() {
    return this.registry.settings
  }

  get buildsDir() {
    return this.settings.buildsRoot && this.settings.buildsRoot.trim() ? resolve(this.settings.buildsRoot) : join(this.registry.root, 'builds')
  }

  /**
   * Where exported `.dshbuild` archives land.
   *
   * A person pressing "Export" expects to find the file in their downloads
   * folder, not inside a hidden state directory, so the downloads folder is the
   * default and the `exportDir` setting only overrides it when filled in.
   */
  get exportsDir() {
    const custom = String(this.settings.exportDir || '').trim()
    return custom ? resolve(custom) : resolveDownloadsDir()
  }

  async source({ refresh = false } = {}) {
    if (this.sourceCache && !refresh) return this.sourceCache
    const detected = await detectInstallation({ installPath: this.settings.installPath })
    if (!detected.ok) throw new Error(detected.error)
    const scan = await scanInstallation(detected.resourcesDir)
    this.sourceCache = { ...detected, scan }
    return this.sourceCache
  }

  async sourceSummary() {
    const source = await this.source()
    const described = await describeInstallation(source)
    return {
      ok: true,
      root: toPosix(source.root),
      resourcesDir: toPosix(source.resourcesDir),
      exeName: source.exeName,
      version: source.version,
      origin: source.origin,
      layout: source.layout,
      described,
      checked: source.checked,
    }
  }

  #assertNameFree(name, exceptId = null) {
    const wanted = String(name || '').trim().toLowerCase()
    if (!wanted) throw new Error('Имя сборки не может быть пустым')
    if (wanted.length > 64) throw new Error('Имя сборки длиннее 64 символов')
    const clash = this.registry.list({ includeRemoved: false }).find(
      (build) => build.name.trim().toLowerCase() === wanted && build.id !== exceptId,
    )
    if (clash) throw new Error(`Сборка «${clash.name}» уже существует`)
  }

  /** Копия и импорт не должны требовать свободного имени: добавляем «(2)», «(3)». */
  #freeName(base, exceptId = null) {
    const clean = String(base || 'Сборка').trim() || 'Сборка'
    const taken = new Set(
      this.registry.list({ includeRemoved: false })
        .filter((build) => build.id !== exceptId)
        .map((build) => build.name.trim().toLowerCase()),
    )
    if (!taken.has(clean.toLowerCase())) return clean
    for (let index = 2; index < 1000; index += 1) {
      const candidate = `${clean} (${index})`
      if (!taken.has(candidate.toLowerCase())) return candidate
    }
    return `${clean} (${Date.now().toString(36)})`
  }

  #diskGuard(source, bytesNeeded) {
    return freeSpace(this.buildsDir).then((space) => {
      if (space.free > 0 && space.free < bytesNeeded) {
        throw new Error(
          `Недостаточно места: нужно ~${humanBytes(bytesNeeded)}, свободно ${humanBytes(space.free)}`,
        )
      }
    })
  }

  #seedProfilePath(explicit) {
    if (explicit && explicit.trim()) return resolve(explicit)
    if (this.settings.seedProfilePath && this.settings.seedProfilePath.trim()) return resolve(this.settings.seedProfilePath)
    const dshHome = this.config.dshHome
    return join(dshHome, 'profiles', 'desktop')
  }

  /**
   * Create a build from the current installation.
   * @param {{ name: string, description?: string, tags?: string[], icon?: string,
   *           seedProfilePath?: string, credentials?: boolean }} input
   */
  async create(input) {
    const name = String(input?.name || '').trim()
    this.#assertNameFree(name)
    const source = await this.source()
    const described = await describeInstallation(source)
    const job = this.jobs.create({ kind: 'create', title: `Создание сборки «${name}»`, total: 7 })
    return await this.jobs.start(job, async (step) => {
      const id = newBuildId(name)
      const target = join(this.buildsDir, id)
      const staging = join(this.registry.stagingDir, id)
      const startedAt = Date.now()
      const sourceInfo = await sourceFingerprint(source)
      const record = {
        id,
        name,
        description: String(input?.description || '').slice(0, 500),
        tags: Array.isArray(input?.tags) ? input.tags.slice(0, 8) : [],
        icon: input?.icon || '🧱',
        notes: '',
        pinned: false,
        status: 'building',
        path: toPosix(target),
        exeName: exeNameFor(id),
        dshVersion: source.version || '',
        source: { kind: 'create', from: toPosix(source.root), at: new Date().toISOString() },
        seedProfile: toPosix(this.#seedProfilePath(input?.seedProfilePath)),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        launchCount: 0,
        lastLaunchedAt: null,
        bytes: 0,
        files: 0,
        integrity: null,
        history: [{ id: 'h0', at: new Date().toISOString(), kind: 'create', status: 'ok', summary: 'Сборка создана из установки' }],
        sourceInfo,
      }
      step.progress({ phase: 'подготовка', percent: 2, message: `Проверяю место и источник: ${humanBytes(described.bytes + described.appBytes)}` })
      await this.#diskGuard(source, Math.round((described.bytes + described.appBytes) * 1.15) + 800 * 1024 * 1024)
      await removeTree(staging)
      await ensureDir(staging)
      step.checkCancel()

      try {
        step.progress({ phase: 'копирую каркас', percent: 8, message: 'exe, dll, runtime Node' })
        await copyFramework(source, staging, {
          hardlink: true,
          exeTarget: record.exeName,
          concurrency: 8,
          onProgress: (state) => {
            const fraction = described.bytes > 0 ? Math.min(1, state.bytes / described.bytes) : 0
            step.progress({ phase: state.stage === 'runtime' ? 'копирую runtime' : 'копирую каркас', percent: 8 + Math.round(fraction * 22) })
          },
        })
        step.checkCancel()

        step.progress({ phase: 'распаковываю приложение', percent: 32, message: source.layout === 'app-dir' ? 'resources/app уже распакован' : 'resources/app.asar → resources/app' })
        const appTarget = join(staging, 'resources', 'app')
        if (source.layout === 'app-dir') {
          await copyTree(join(source.resourcesDir, 'app'), appTarget, {
            hardlink: false,
            concurrency: 8,
            onProgress: (state) => {
              const fraction = described.appBytes > 0 ? Math.min(1, state.bytes / described.appBytes) : 0
              step.progress({ percent: 32 + Math.round(fraction * 40) })
            },
          })
        } else {
          const asar = openAsar(join(source.resourcesDir, 'app.asar'))
          try {
            asar.extract(appTarget, {
              onProgress: (state) => {
                const fraction = state.total > 0 ? Math.min(1, state.done / state.total) : 0
                step.progress({ percent: 32 + Math.round(fraction * 40), message: `${state.done} из ${state.total} файлов` })
              },
            })
          } finally {
            asar.close()
          }
        }
        step.checkCancel()

        step.progress({ phase: 'настраиваю сборку', percent: 74 })
        await this.#writeAppPackage(appTarget, record, source)
        await this.#seedProfile(staging, record, input)
        await writeLauncher(staging, { exeName: record.exeName, buildId: record.id })
        await this.#writeMarker(staging, record, sourceInfo)
        await ensureDir(join(staging, 'project'))
        await ensureDir(join(staging, 'data'))
        await ensureDir(join(staging, '.forge', 'snapshots'))
        step.checkCancel()

        step.progress({ phase: 'проверяю', percent: 84 })
        const check = await this.#integrityAt(staging, record)
        if (!check.ok) throw new Error(`Сборка не прошла проверку: ${check.errors.join('; ')}`)
        step.checkCancel()

        step.progress({ phase: 'фиксирую', percent: 92 })
        await ensureDir(this.buildsDir)
        if (await pathExists(target)) throw new Error(`Каталог сборки уже существует: ${target}`)
        await withRetry(() => rename(staging, target), `commit ${target}`)
        const size = await sizeOfTree(target)
        record.files = size.files
        record.bytes = size.bytes
        record.status = 'ready'
        record.integrity = { checkedAt: new Date().toISOString(), ok: check.ok, hash: check.hash }
        record.files = size.files
        record.bytes = size.bytes
        await this.registry.upsert(record)
        await this.registry.event({ kind: 'build.created', buildId: id, message: `Создана сборка «${name}» за ${Math.round((Date.now() - startedAt) / 1000)} с`, level: 'success' })
        step.progress({ percent: 100, phase: 'готово', message: humanBytes(size.bytes) })
        return this.registry.get(id)
      } catch (error) {
        await removeTree(staging).catch(() => {})
        await this.registry.event({ kind: 'build.failed', buildId: record.id, message: `Не удалось создать сборку: ${error.message}`, level: 'error' })
        throw error
      }
    })
  }

  /** Copy an existing build (including data) under a new name. */
  async duplicate(id, input = {}) {
    const original = this.registry.require(id)
    const requested = String(input.name || `${original.name} (копия)`).trim()
    const name = input.name ? requested : this.#freeName(requested)
    if (input.name) this.#assertNameFree(name)
    const job = this.jobs.create({ kind: 'duplicate', buildId: id, title: `Копия «${name}»`, total: 6 })
    return await this.jobs.start(job, async (step) => {
      const newId = newBuildId(name)
      const target = join(this.buildsDir, newId)
      const staging = join(this.registry.stagingDir, newId)
      await removeTree(staging)
      const size = await sizeOfTree(original.path)
      try {
        step.progress({ phase: 'копирую сборку', percent: 5, message: humanBytes(size.bytes) })
        await copyTree(original.path, staging, {
          hardlink: true,
          concurrency: 8,
          onProgress: (state) => {
            const fraction = size.bytes > 0 ? Math.min(1, state.bytes / size.bytes) : 0
            step.progress({ percent: 5 + Math.round(fraction * 80) })
          },
          filter: (rel) => !rel.startsWith('.forge/'),
        })
        step.checkCancel()
        const record = {
          ...original,
          id: newId,
          name,
          status: 'ready',
          path: toPosix(target),
          exeName: exeNameFor(newId),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          launchCount: 0,
          lastLaunchedAt: null,
          pinned: false,
          history: [{ id: 'h0', at: new Date().toISOString(), kind: 'duplicate', status: 'ok', summary: `Копия сборки ${original.id}` }],
          source: { kind: 'duplicate', from: original.id, at: new Date().toISOString() },
        }
        step.progress({ phase: 'перенастраиваю', percent: 88 })
        await this.#writeAppPackage(join(staging, 'resources', 'app'), record, { version: original.dshVersion })
        const oldExe = join(staging, original.exeName)
        if (oldExe !== join(staging, record.exeName)) {
          if (await pathExists(oldExe)) await rename(oldExe, join(staging, record.exeName))
        }
        await writeLauncher(staging, { exeName: record.exeName, buildId: newId })
        await this.#writeMarker(staging, record, original.sourceInfo || {})
        const check = await this.#integrityAt(staging, record)
        if (!check.ok) throw new Error(check.errors.join('; '))
        await ensureDir(this.buildsDir)
        await withRetry(() => rename(staging, target), `commit ${target}`)
        const newSize = await sizeOfTree(target)
        record.files = newSize.files
        record.bytes = newSize.bytes
        await this.registry.upsert(record)
        step.progress({ percent: 100, phase: 'готово' })
        return this.registry.get(newId)
      } catch (error) {
        await removeTree(staging).catch(() => {})
        throw error
      }
    })
  }

  async #writeAppPackage(appDir, record, source) {
    const file = join(appDir, 'package.json')
    const pkg = await readJson(file, null)
    if (!pkg) throw new Error(`Не найден package.json приложения: ${file}`)
    // Имя приложения должно быть ASCII: Electron строит из него путь профиля
    // (%APPDATA%\<productName>) и на не-ASCII пути падает до запуска main.js.
    const appId = appIdFor(record.id)
    pkg.name = appId
    pkg.productName = appId
    pkg.dshForge = {
      buildId: record.id,
      buildName: record.name,
      createdAt: record.createdAt,
      sourceVersion: source?.version || record.dshVersion || '',
    }
    delete pkg.build?.appId
    await writeJsonAtomic(file, pkg)
    // A build must never self-update: the updater is enabled by this file.
    await removeTree(join(appDir, '..', 'app-update.yml')).catch(() => {})
    return pkg
  }

  async #seedProfile(staging, record, input) {
    if (!this.settings.seedProfile) return { skipped: true }
    const sourceProfile = this.#seedProfilePath(input?.seedProfilePath)
    if (!(await pathExists(join(sourceProfile, 'package.json')))) {
      await this.registry.event({ kind: 'seed.skipped', buildId: record.id, level: 'warn', message: `Профиль-образец не найден: ${sourceProfile}. Сборка стартует с чистым профилем.` })
      return { skipped: true, reason: 'no-profile' }
    }
    const target = join(staging, profileDefaults())
    await copyTree(sourceProfile, target, {
      hardlink: false,
      concurrency: 8,
      skipIdentical: false,
      filter: (rel) => {
        if (rel === 'lock' || rel === 'lock/') return false
        if (rel.startsWith('lock/')) return false
        // Сам Forge внутрь сборки не сеем: сборка — это продукт, а не ещё одна
        // витрина Forge. Иначе вложенный плагин падает и валит старт DSH.
        if (rel === 'node_modules/@local/dsh-forge') return false
        if (rel.startsWith('node_modules/@local/dsh-forge/')) return false
        return true
      },
    })
    await this.#stripForgeFromProfile(target)
    // Credentials live at DSH_HOME root; copy them so the build can talk to the model.
    // Это файл, а не каталог: copyTree создал бы каталог и DSH упал с EISDIR.
    const credentials = join(this.config.dshHome, '.credentials.yaml')
    if (this.settings.credentialSharing && (await pathExists(credentials))) {
      const targetFile = join(staging, 'data', '.credentials.yaml')
      await mkdir(dirname(targetFile), { recursive: true })
      await copyFile(credentials, targetFile)
      await chmodSafe(targetFile, 0o600)
    }
    return { profile: toPosix(target) }
  }

  /** Убирает упоминания Forge из посеянного профиля (deps + dsh.profile.bundles). */
  async #stripForgeFromProfile(profileDir) {
    const file = join(profileDir, 'package.json')
    const pkg = await readJson(file, null)
    if (!pkg) return
    let changed = false
    if (pkg.dependencies && Object.prototype.hasOwnProperty.call(pkg.dependencies, '@local/dsh-forge')) {
      delete pkg.dependencies['@local/dsh-forge']
      changed = true
    }
    const bundles = pkg.dsh?.profile?.bundles
    if (Array.isArray(bundles) && bundles.includes('@local/dsh-forge')) {
      pkg.dsh.profile.bundles = bundles.filter((entry) => entry !== '@local/dsh-forge')
      changed = true
    }
    if (changed) {
      await writeJsonAtomic(file, pkg)
      const lockfile = join(profileDir, 'pnpm-lock.yaml')
      if (await pathExists(lockfile)) await removeTree(lockfile).catch(() => {})
    }
  }

  async #writeMarker(dir, record, sourceInfo) {
    const marker = {
      format: BUILD_FORMAT,
      formatVersion: BUILD_FORMAT_VERSION,
      id: record.id,
      name: record.name,
      exeName: record.exeName,
      dshVersion: record.dshVersion,
      createdAt: record.createdAt,
      dshHome: 'data',
      profile: toPosix(profileDefaults()),
      source: sourceInfo,
      forgeVersion: this.config.forgeVersion || '0.1.0',
    }
    await writeJsonAtomic(join(dir, MARKER_FILE), marker)
    await writeTextAtomic(join(dir, 'README.forge.md'), agentReadme(record, sourceInfo))
    await writeJsonAtomic(join(dir, 'forge-context.json'), {
      schemaVersion: 1,
      build: { id: record.id, name: record.name, exeName: record.exeName, dshVersion: record.dshVersion },
      paths: {
        root: '.',
        app: 'resources/app',
        dsh: 'resources/app/dsh',
        bundledPlugins: 'resources/app/dsh/node_modules',
        profile: toPosix(profileDefaults()),
        dshHome: 'data',
        project: 'project',
        launcher: 'launch-forge.cmd',
      },
      notes: [
        'resources/app — распакованный app.asar; правки применяются на следующем запуске.',
        'Профиль (плагины, настройки) лежит в data/profiles/desktop.',
        'Не удаляйте data/ и не включайте автообновление.',
      ],
    })
  }

  async integrity(id) {
    const build = this.registry.require(id)
    const result = await this.#integrityAt(build.path, build)
    await this.registry.patch(id, {
      integrity: { checkedAt: new Date().toISOString(), ...result },
      status: result.ok ? 'ready' : 'broken',
    })
    return result
  }

  async #integrityAt(dir, record) {
    const errors = []
    const exe = join(dir, record.exeName)
    if (!(await pathExists(exe))) errors.push(`нет ${record.exeName}`)
    const appPkg = join(dir, 'resources', 'app', 'package.json')
    if (!(await pathExists(appPkg))) errors.push('нет resources/app/package.json')
    const dshPkg = join(dir, 'resources', 'app', 'dsh', 'package.json')
    if (!(await pathExists(dshPkg))) errors.push('нет resources/app/dsh/package.json')
    const profilePkg = join(dir, profileDefaults(), 'package.json')
    if (!(await pathExists(profilePkg))) errors.push('нет профиля data/profiles/desktop/package.json')
    if (await pathExists(join(dir, 'resources', 'app-update.yml'))) errors.push('app-update.yml не должен существовать')
    let hash = null
    if (errors.length === 0) {
      const pkg = await readJson(appPkg, null)
      const dsh = await readJson(dshPkg, null)
      const profile = await readJson(profilePkg, null)
      hash = await hashTree(join(dir, 'resources', 'app'), { limit: 800 })
      void pkg
      void dsh
      void profile
    }
    return { ok: errors.length === 0, errors, hash: hash?.hash || null, files: hash?.files || 0, checkedAt: new Date().toISOString() }
  }

  /** Confirm the build can be launched (exe exists, layout sane). */
  async ensureLaunchable(id) {
    const build = this.registry.require(id)
    if (build.status === 'removed') throw new Error('Сборка удалена')
    const exe = join(build.path, build.exeName)
    if (!(await pathExists(exe))) {
      await this.registry.patch(id, { status: 'broken' })
      throw new Error(`Исполняемый файл не найден: ${exe}. Проверьте целостность сборки.`)
    }
    return build
  }

  /** Launch detached; DSH_HOME points at the build's own data directory. */
  async launch(id, extraArgs = []) {
    const build = await this.ensureLaunchable(id)
    const exe = join(build.path, build.exeName)
    const args = [...(Array.isArray(this.settings.launchArgs) ? this.settings.launchArgs : []), ...extraArgs]
    // stdout/stderr идут в файл: под Windows у GUI-процесса нет консоли, и без
    // этого при молчаливом падении не остаётся вообще никаких следов.
    const logDir = join(build.path, '.forge')
    await mkdir(logDir, { recursive: true })
    const logPath = join(logDir, 'launch.log')
    let stdio = 'ignore'
    try {
      const fd = openSync(logPath, 'a')
      appendFileSync(
        logPath,
        `\n=== ${new Date().toISOString()} запуск ${id} (DSH_HOME=${join(build.path, 'data')})\n`,
      )
      stdio = ['ignore', fd, fd]
    } catch { /* без файла лога запуск всё равно должен состояться */ }
    const child = spawn(exe, args, {
      cwd: build.path,
      detached: true,
      stdio,
      windowsHide: false,
      env: launchEnvironment(build),
    })
    const early = await new Promise((done) => {
      let settled = false
      const finish = (value) => {
        if (settled) return
        settled = true
        done(value)
      }
      child.once('exit', (code, signal) => finish({ exitedEarly: true, code, signal }))
      child.once('error', (error) => finish({ exitedEarly: true, code: null, signal: null, error: error.message }))
      setTimeout(() => finish({ exitedEarly: false }), 2000).unref?.()
    })
    child.unref()
    this.launched.set(build.id, { pid: child.pid, at: Date.now(), logPath })
    // Долгий сторож: если процесс умирает через 3–60 секунд, это тоже ошибка
    // запуска, и пользователь должен увидеть причину в истории сборки.
    child.once('exit', (code, signal) => {
      this.launched.delete(build.id)
      if (early.exitedEarly) return
      if (!early.exitedEarly && code !== 0) {
        this.registry.addHistory(build.id, {
          kind: 'launch',
          status: 'error',
          summary: `Процесс завершился (код ${code ?? '?'}${signal ? `, сигнал ${signal}` : ''}); лог: .forge/launch.log`,
        }).catch(() => {})
      }
    })
    await this.registry.patch(id, {
      launchCount: (build.launchCount || 0) + 1,
      lastLaunchedAt: new Date().toISOString(),
    })
    if (early.exitedEarly) {
      const detail = early.error || `код ${early.code ?? '?'}${early.signal ? `, сигнал ${early.signal}` : ''}`
      await this.registry.addHistory(id, {
        kind: 'launch',
        status: 'error',
        summary: `Процесс завершился сразу после старта (${detail}) — сборка не открылась`,
      })
      return {
        pid: child.pid,
        exe: toPosix(exe),
        exitedEarly: true,
        code: early.code,
        signal: early.signal,
        error: early.error || null,
        logPath: toPosix(logPath),
      }
    }
    await this.registry.addHistory(id, { kind: 'launch', status: 'ok', summary: `Запуск (pid ${child.pid})` })
    return { pid: child.pid, exe: toPosix(exe), exitedEarly: false, logPath: toPosix(logPath) }
  }

  async stop(id) {
    const entry = this.launched.get(id)
    if (!entry) return { stopped: false }
    try {
      await new Promise((done) => {
        const killer = spawn('taskkill', ['/PID', String(entry.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
        killer.on('exit', () => done())
        killer.on('error', () => done())
      })
      this.launched.delete(id)
      return { stopped: true, pid: entry.pid }
    } catch {
      return { stopped: false, pid: entry.pid }
    }
  }

  async update(id, patch) {
    const build = this.registry.require(id)
    const allowed = {}
    for (const key of ['name', 'description', 'tags', 'icon', 'notes', 'pinned']) {
      if (patch[key] !== undefined) allowed[key] = patch[key]
    }
    if (allowed.name !== undefined) {
      this.#assertNameFree(allowed.name, id)
      allowed.name = String(allowed.name).trim()
      const appPkgFile = join(build.path, 'resources', 'app', 'package.json')
      const pkg = await readJson(appPkgFile, null)
      if (pkg) {
        pkg.productName = allowed.name
        await writeJsonAtomic(appPkgFile, pkg)
      }
    }
    if (allowed.tags) allowed.tags = allowed.tags.slice(0, 8)
    const updated = await this.registry.patch(id, allowed)
    await this.registry.addHistory(id, { kind: 'update', status: 'ok', summary: `Изменены поля: ${Object.keys(allowed).join(', ')}` })
    return updated
  }

  async remove(id, { purge = false } = {}) {
    const build = this.registry.require(id)
    const job = this.jobs.create({ kind: purge ? 'purge' : 'trash', buildId: id, title: `Удаление «${build.name}»`, total: 3 })
    return await this.jobs.start(job, async (step) => {
      step.progress({ phase: 'перемещаю в корзину', percent: 20 })
      const trashed = await this.registry.moveToTrash(build.path, { label: build.name })
      if (purge) {
        if (trashed) await removeTree(trashed)
      }
      await this.registry.remove(id, { permanent: true })
      await this.registry.event({ kind: 'build.removed', buildId: id, level: 'warn', message: `Удалена сборка «${build.name}»${purge ? ' (безвозвратно)' : ' (в корзину)'}` })
      step.progress({ percent: 100, phase: 'готово' })
      return { trashed: toPosix(trashed || ''), purge }
    })
  }

  async openFolder(id) {
    const build = this.registry.require(id)
    await new Promise((done) => {
      const opener = spawn('explorer.exe', [build.path], { detached: true, stdio: 'ignore' })
      opener.unref()
      opener.on('error', () => done())
      setTimeout(done, 300)
    })
    return { path: build.path }
  }

  listTrash() {
    return readdir(this.registry.trashDir).catch(() => []).then((names) => names.map((name) => ({ name })))
  }

  /**
   * Export a build to a single .dshbuild (ZIP) file.
   * @param {string} id
   * @param {{ includeData?: boolean, includeProject?: boolean, compress?: boolean, destination?: string }} options
   */
  async exportBuild(id, options = {}) {
    const build = this.registry.require(id)
    const includeData = options.includeData !== false
    const includeProject = options.includeProject !== false
    const job = this.jobs.create({ kind: 'export', buildId: id, title: `Экспорт «${build.name}»`, total: 5 })
    return await this.jobs.start(job, async (step) => {
      await ensureDir(this.exportsDir)
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const file = options.destination || join(this.exportsDir, `${build.id}-${stamp}.dshbuild`)
      await ensureDir(join(file, '..'))
      const skip = (rel) => {
        if (rel.startsWith('.forge/snapshots')) return true
        if (!includeData && (rel === 'data' || rel.startsWith('data/'))) return true
        if (!includeProject && (rel === 'project' || rel.startsWith('project/'))) return true
        if (rel === 'launch-forge.ps1') return true
        return false
      }
      step.progress({ phase: 'считаю файлы', percent: 2 })
      const files = []
      const stack = ['']
      while (stack.length > 0) {
        const rel = stack.pop()
        const abs = join(build.path, rel)
        const entries = await readdir(abs, { withFileTypes: true }).catch(() => [])
        for (const entry of entries) {
          const childRel = rel ? `${rel}/${entry.name}` : entry.name
          if (skip(childRel)) continue
          if (entry.isDirectory()) stack.push(childRel)
          else if (entry.isFile()) files.push(childRel)
        }
      }
      files.sort()
      let totalBytes = 0
      for (const rel of files) {
        try { totalBytes += (await stat(join(build.path, rel))).size } catch { /* raced */ }
      }
      const manifest = {
        format: BUILD_FORMAT,
        formatVersion: BUILD_FORMAT_VERSION,
        id: build.id,
        name: build.name,
        description: build.description,
        tags: build.tags,
        icon: build.icon,
        dshVersion: build.dshVersion,
        exeName: build.exeName,
        createdAt: new Date().toISOString(),
        sourceBuildCreatedAt: build.createdAt,
        includes: { data: includeData, project: includeProject, credentials: false },
        totals: { files: files.length, bytes: totalBytes },
        environment: {
          platform: process.platform,
          arch: process.arch,
          forgeVersion: this.config.forgeVersion || '0.1.0',
        },
      }
      const tmpDir = join(this.registry.stagingDir, `export-${Date.now()}`)
      await ensureDir(tmpDir)
      const manifestTmp = join(tmpDir, 'manifest.json')
      const { writeFile } = await import('node:fs/promises')
      await writeFile(manifestTmp, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
      step.progress({ phase: 'упаковываю', percent: 5, total: files.length + 1, message: `${files.length} файлов · ${humanBytes(totalBytes)}` })
      const writer = new ZipWriter(file)
      try {
        // Manifest goes first: a reader can fail fast without walking the archive.
        await writer.addFile(manifestTmp, 'manifest.json', { compress: true })
        let done = 0
        let bytes = 0
        for (const rel of files) {
          step.checkCancel()
          const info = await writer.addFile(join(build.path, rel), rel, { compress: options.compress !== false })
          done += 1
          bytes += info.size
          if (done % 25 === 0 || done === files.length) {
            step.progress({ percent: 5 + Math.round((done / Math.max(1, files.length)) * 90), message: `${done}/${files.length} · ${humanBytes(bytes)}` })
          }
        }
        writer.close()
      } catch (error) {
        writer.abort()
        await removeTree(file).catch(() => {})
        throw error
      } finally {
        await removeTree(tmpDir).catch(() => {})
      }
      const info = await stat(file)
      await this.registry.addHistory(id, { kind: 'export', status: 'ok', summary: `Экспорт ${humanBytes(info.size)}` })
      await this.registry.patch(id, { lastExport: { at: new Date().toISOString(), file: toPosix(file), bytes: info.size } })
      await this.registry.event({ kind: 'build.exported', buildId: id, level: 'success', message: `Экспорт «${build.name}»: ${humanBytes(info.size)}` })
      step.progress({ percent: 100, phase: 'готово', message: humanBytes(info.size) })
      return { file: toPosix(file), bytes: info.size, files: files.length }
    })
  }

  /**
   * Import a .dshbuild archive into the library.
   * @param {string} file
   * @param {{ name?: string, includeData?: boolean }} options
   */
  async importBuild(file, options = {}) {
    if (!(await pathExists(file))) throw new Error(`Файл не найден: ${file}`)
    const shortName = file.split(/[\\/]/).pop()
    const job = this.jobs.create({ kind: 'import', title: `Импорт ${shortName}`, total: 6 })
    return await this.jobs.start(job, async (step) => {
      step.progress({ phase: 'читаю архив', percent: 4 })
      let zip
      try {
        zip = openZip(file)
      } catch (error) {
        throw new Error(`Это не .dshbuild: ${error.message}`)
      }
      try {
        let manifest
        try {
          manifest = JSON.parse(zip.read('manifest.json').toString('utf8'))
        } catch {
          throw new Error('В архиве нет manifest.json — это не сборка Forge')
        }
        if (manifest.format !== BUILD_FORMAT) throw new Error(`Неизвестный формат: ${manifest.format}`)
        if (Number(manifest.formatVersion) > BUILD_FORMAT_VERSION) {
          throw new Error(`Формат ${manifest.formatVersion} новее, чем понимает эта версия Forge (${BUILD_FORMAT_VERSION})`)
        }
        const requested = String(options.name || manifest.name || 'Импорт').trim()
        // Архив мог быть выгружен из этой же библиотеки: имя занимать не обязательно.
        const name = options.name ? (this.#assertNameFree(requested), requested) : this.#freeName(requested)
        const id = newBuildId(name)
        const staging = join(this.registry.stagingDir, id)
        await removeTree(staging)
        await ensureDir(staging)
        const entries = zip.list().filter((entry) => entry.name !== 'manifest.json')
        const totalBytes = entries.reduce((sum, entry) => sum + (entry.size || 0), 0)
        await this.#diskGuard({}, totalBytes * 1.1 + 700 * 1024 * 1024)
        let done = 0
        let bytes = 0
        try {
          for (const entry of entries) {
            step.checkCancel()
            if (!options.includeData && (entry.name === 'data' || entry.name.startsWith('data/'))) continue
            await zip.extractEntry(entry.name, join(staging, entry.name))
            done += 1
            bytes += entry.size || 0
            if (done % 25 === 0 || done === entries.length) {
              step.progress({ phase: 'распаковываю', percent: 10 + Math.round((done / Math.max(1, entries.length)) * 65), message: `${done}/${entries.length} · ${humanBytes(bytes)}` })
            }
          }
        } catch (error) {
          await removeTree(staging).catch(() => {})
          throw new Error(`Архив повреждён на файле ${done}: ${error.message}`)
        }
        step.progress({ phase: 'проверяю сборку', percent: 80 })
        const record = {
          id,
          name,
          description: manifest.description || '',
          tags: Array.isArray(manifest.tags) ? manifest.tags : [],
          icon: manifest.icon || '📦',
          notes: '',
          pinned: false,
          status: 'ready',
          path: toPosix(join(this.buildsDir, id)),
          exeName: manifest.exeName || exeNameFor(id),
          dshVersion: manifest.dshVersion || '',
          source: { kind: 'import', from: toPosix(file), at: new Date().toISOString() },
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          launchCount: 0,
          lastLaunchedAt: null,
          bytes: 0,
          files: 0,
          history: [{ id: 'h0', at: new Date().toISOString(), kind: 'import', status: 'ok', summary: `Импорт из ${shortName}` }],
        }
        await this.#writeAppPackage(join(staging, 'resources', 'app'), record, { version: manifest.dshVersion })
        const wantedExe = exeNameFor(id)
        if (record.exeName !== wantedExe) {
          const from = join(staging, record.exeName)
          if (await pathExists(from)) await rename(from, join(staging, wantedExe))
          record.exeName = wantedExe
        }
        await writeLauncher(staging, { exeName: record.exeName, buildId: id })
        // Экспорт по умолчанию не несёт личный data: профиль восстанавливаем из образца.
        if (!(await pathExists(join(staging, 'data', 'profiles', 'desktop', 'package.json')))) {
          step.progress({ phase: 'готовлю профиль', percent: 86 })
          await this.#seedProfile(staging, record, {})
        }
        await this.#writeMarker(staging, record, manifest.environment || {})
        const check = await this.#integrityAt(staging, record)
        if (!check.ok) {
          await removeTree(staging).catch(() => {})
          throw new Error(`Сборка неполная: ${check.errors.join('; ')}`)
        }
        step.progress({ phase: 'регистрирую', percent: 92 })
        await ensureDir(this.buildsDir)
        await withRetry(() => rename(staging, join(this.buildsDir, id)), 'commit import')
        const size = await sizeOfTree(join(this.buildsDir, id))
        record.files = size.files
        record.bytes = size.bytes
        record.integrity = check
        await this.registry.upsert(record)
        await this.registry.event({ kind: 'build.imported', buildId: id, level: 'success', message: `Импортирована сборка «${name}»` })
        step.progress({ percent: 100, phase: 'готово' })
        return this.registry.get(id)
      } finally {
        zip.close()
      }
    })
  }

  /** Full catalog used by the UI and by the coding agent. */
  async catalog({ refresh = false } = {}) {
    const file = join(this.registry.cacheDir, 'catalog.json')
    if (!refresh && (await pathExists(file))) {
      const cached = await readJson(file, null)
      if (cached && cached.installation) return cached
    }
    const source = await this.source({ refresh })
    const seed = this.#seedProfilePath('')
    const catalog = await buildCatalog({
      installation: { ...source.scan, resourcesDir: source.resourcesDir },
      profileDir: seed,
      seedProfileDir: seed,
    })
    await writeJsonAtomic(file, catalog)
    return catalog
  }
}
