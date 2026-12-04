window.__ModuleLoader__.load({
  id: 'dsh-forge',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback, useMemo } = React

    // ── localization ────────────────────────────────────────────────────────
    // The panel ships its own tiny dictionary so a build works on any DSH
    // version without depending on the locale service. The language follows
    // the browser, can be overridden in Settings and is stored in localStorage.
    const LOCALES = {
      ru: {
        newBuild: 'Новая сборка',
        nameRequired: 'Нужно имя сборки',
        sourceLine: 'Источник: {source} · {size}',
        sourceDetecting: 'Источник определяется…',
    platformNote: 'Сборки создаются из DeepSeek Harness Desktop для Windows x64. На {platform} панель, каталог и библиотека работают, а создание сборки объяснит ограничение.',
        namePlaceholder: 'Имя сборки, например «Моя тема»',
        descriptionPlaceholder: 'Описание (необязательно)',
        cancel: 'Отмена',
        creating: 'Создаю…',
        create: 'Создать',
        running: 'запущена',
        pinned: 'закреплена',
        buildMeta: '{size} · {files} файлов · {id}{integrity}',
        integrityOk: 'целостность ок',
        integrityError: 'целостность: ошибка',
        lastActivity: 'Последнее: {what}',
        stop: 'Остановить',
        launch: 'Запустить',
        openFolder: 'Открыть папку',
        check: 'Проверить',
        restoreAi: 'Вернуть снимок ИИ',
        restoreConfirm: 'Вернуть файлы сборки «{name}» к последнему снимку перед правками ИИ? Текущее состояние тоже сохранится.',
        restored: 'Возвращено файлов: {restored}, удалено: {removed}',
        snapshotSaved: 'Снимок перед правками: {id}',
        export: 'Экспорт',
        duplicate: 'Копия',
        delete: 'Удалить',
        launchPid: 'Запуск: pid {pid}',
        stopped: 'Сборка остановлена',
        exported: 'Экспорт: {file}',
        duplicated: 'Копия: {name}',
        removed: 'Сборка удалена',
        done: 'готово',
        importPathOnly: 'Импорт по абсолютному пути не удался: {message}. Файл «{file}» пока не импортирован.',
        imported: 'Импорт: {name}',
        searchBuilds: 'Поиск по сборкам',
        importBtn: 'Импорт',
        refreshBtn: 'Обновить',
        sourceSummary: 'Источник: {root}{version} · свободное место проверяется при сборке',
        nothingFound: 'Ничего не найдено',
        noBuildsYet: 'Сборок ещё нет',
        tryAnother: 'Попробуйте другой запрос.',
        firstBuildHint: 'Создайте первую сборку — она станет отдельным приложением со своим кодом, данными и запуском.',
        copyName: '{name} (копия)',
        deleteConfirm: 'Удалить сборку «{name}»? Код и данные будут удалены.',
        openAiEditor: 'Открыть ИИ-редактор',
        aiEditNote: 'Правки ИИ применяются к файлам выбранной сборки и видны после её перезапуска.',
        needBuild: 'Сначала создайте и выберите сборку',
        noText: '(без текста)',
        errorPrefix: 'Ошибка: {message}',
        hintVersion: 'Версия',
        hintName: 'Название',
        hintTheme: 'Тема',
        hintPanel: 'Панель',
        hintTool: 'Инструмент',
        hintStartup: 'Автозапуск',
        hintModel: 'Модель',
        hintCustom: 'Своя задача',
        buildLabel: 'Сборка',
        noBuildsOption: '— нет сборок —',
        whatToAsk: 'Что можно попросить',
        askExamples: '«Сделай тёмную тему с зелёными акцентами», «добавь панель заметок», «поменяй версию на 1.1.0», «добавь инструмент, который считает файлы в папке». ИИ прочитает файлы сборки, внесёт правки и покажет, что изменил.',
        you: 'Вы',
        thinking: 'Думаю…',
        aiPlaceholder: 'Опишите, что изменить в сборке…',
        editIn: 'Правки в {name} · Ctrl+Enter — отправить',
        chooseBuild: 'Выберите сборку',
        cancelRun: 'Отменить',
        working: 'Работаю…',
        send: 'Отправить',
        catalogSearch: 'Поиск плагинов и пакетов',
        scanning: 'Сканирую…',
        rescan: 'Пересканировать',
        catalogTitle: 'Каталог сборки',
        installLine: 'Установка: DSH {version} · Node {node} · pnpm {pnpm}',
        countsLine: 'Пакетов в приложении: {bundled} · инструментов: {tools} · слотов: {slots} · плагинов профиля: {plugins}',
        settingsSaved: 'Настройки сохранены',
        location: 'Расположение',
        buildsRoot: 'Каталог сборок',
        defaultBuildsRoot: 'по умолчанию: <DSH_HOME>/forge',
        exportDir: 'Куда экспортировать .dshbuild',
        exportDirHint: 'пусто — папка «Загрузки» пользователя',
        installPath: 'Установленный DeepSeek Harness',
        autoDetected: 'определяется автоматически',
        seedProfilePath: 'Профиль-образец для новых сборок',
        defaultProfile: 'по умолчанию — текущий профиль',
        copying: 'Копирование',
        copyFramework: 'Копировать exe и dll оболочки',
        copyRuntime: 'Копировать встроенные Node.js и pnpm',
        seedProfile: 'Копировать профиль и настройки',
        credentialSharing: 'Делиться ключами доступа из основной установки',
        autoSnapshot: 'Снимать снимок перед правками ИИ',
        keepBackups: 'Сколько резервных копий держать',
        maxParallelJobs: 'Параллельных операций',
        saving: 'Сохраняю…',
        save: 'Сохранить',
        settingsNote: 'Изменения применяются к следующим операциям; уже созданные сборки не меняются.',
        language: 'Язык интерфейса',
        langRu: 'Русский',
        langEn: 'English',
        langZh: '中文',
        hostUnreachable: 'Не удалось связаться с хостом DSH Forge: {message}',
        tabBuilds: 'Сборки',
        tabAi: 'ИИ-редактор',
        tabCatalog: 'Каталог',
        tabSettings: 'Настройки',
        buildsCount: '{count} сборок · {path}',
        connecting: 'подключение к хосту…',
        unitB: 'Б',
        unitKB: 'КБ',
        unitMB: 'МБ',
        unitGB: 'ГБ',
        status_ready: 'готова',
        status_broken: 'сломана',
        status_building: 'создаётся',
        status_importing: 'импортируется',
        status_exporting: 'экспортируется',
      },
      en: {
        newBuild: 'New build',
        nameRequired: 'A build name is required',
        sourceLine: 'Source: {source} · {size}',
        sourceDetecting: 'Detecting the source…',
    platformNote: 'Builds are made from DeepSeek Harness Desktop for Windows x64. On {platform} the panel, the catalog and the library work; creating a build explains the limit.',
        namePlaceholder: 'Build name, e.g. "My theme"',
        descriptionPlaceholder: 'Description (optional)',
        cancel: 'Cancel',
        creating: 'Creating…',
        create: 'Create',
        running: 'running',
        pinned: 'pinned',
        buildMeta: '{size} · {files} files · {id}{integrity}',
        integrityOk: 'integrity ok',
        integrityError: 'integrity error',
        lastActivity: 'Last: {what}',
        stop: 'Stop',
        launch: 'Launch',
        openFolder: 'Open folder',
        check: 'Verify',
        restoreAi: 'Restore AI snapshot',
        restoreConfirm: 'Restore build "{name}" to the last snapshot taken before AI edits? The current state is kept as a safety snapshot.',
        restored: 'Restored {restored} file(s), removed {removed}',
        snapshotSaved: 'Snapshot before edits: {id}',
        export: 'Export',
        duplicate: 'Duplicate',
        delete: 'Delete',
        launchPid: 'Launched: pid {pid}',
        stopped: 'Build stopped',
        exported: 'Exported: {file}',
        duplicated: 'Duplicated: {name}',
        removed: 'Build deleted',
        done: 'done',
        importPathOnly: 'Importing by path failed: {message}. The file "{file}" was not imported yet.',
        imported: 'Imported: {name}',
        searchBuilds: 'Search builds',
        importBtn: 'Import',
        refreshBtn: 'Refresh',
        sourceSummary: 'Source: {root}{version} · free space is checked while building',
        nothingFound: 'Nothing found',
        noBuildsYet: 'No builds yet',
        tryAnother: 'Try another query.',
        firstBuildHint: 'Create your first build: a separate application with its own code, data and process.',
        copyName: '{name} (copy)',
        deleteConfirm: 'Delete build "{name}"? Its code and data will be removed.',
        openAiEditor: 'Open AI editor',
        aiEditNote: 'AI edits change the files of the selected build and take effect after you relaunch it.',
        needBuild: 'Create and select a build first',
        noText: '(no text)',
        errorPrefix: 'Error: {message}',
        hintVersion: 'Version',
        hintName: 'Name',
        hintTheme: 'Theme',
        hintPanel: 'Panel',
        hintTool: 'Tool',
        hintStartup: 'Autostart',
        hintModel: 'Model',
        hintCustom: 'Custom task',
        buildLabel: 'Build',
        noBuildsOption: '— no builds —',
        whatToAsk: 'What you can ask',
        askExamples: '"Make a dark theme with green accents", "add a notes panel", "bump the version to 1.1.0", "add a tool that counts files in a folder". The AI reads the build files, edits them and lists what changed.',
        you: 'You',
        thinking: 'Thinking…',
        aiPlaceholder: 'Describe what to change in the build…',
        editIn: 'Editing {name} · Ctrl+Enter to send',
        chooseBuild: 'Choose a build',
        cancelRun: 'Cancel',
        working: 'Working…',
        send: 'Send',
        catalogSearch: 'Search plugins and packages',
        scanning: 'Scanning…',
        rescan: 'Rescan',
        catalogTitle: 'Build catalog',
        installLine: 'Install: DSH {version} · Node {node} · pnpm {pnpm}',
        countsLine: 'App packages: {bundled} · tools: {tools} · slots: {slots} · profile plugins: {plugins}',
        settingsSaved: 'Settings saved',
        location: 'Locations',
        buildsRoot: 'Builds folder',
        defaultBuildsRoot: 'default: <DSH_HOME>/forge',
        exportDir: 'Where .dshbuild archives are saved',
        exportDirHint: 'empty — the user’s Downloads folder',
        installPath: 'DeepSeek Harness installation',
        autoDetected: 'detected automatically',
        seedProfilePath: 'Profile template for new builds',
        defaultProfile: 'default: the current profile',
        copying: 'Copying',
        copyFramework: 'Copy the shell exe and dlls',
        copyRuntime: 'Copy bundled Node.js and pnpm',
        seedProfile: 'Copy the profile and settings',
        credentialSharing: 'Share credentials from the main installation',
        autoSnapshot: 'Snapshot before AI edits',
        keepBackups: 'Backups to keep',
        maxParallelJobs: 'Parallel operations',
        saving: 'Saving…',
        save: 'Save',
        settingsNote: 'Changes apply to future operations; existing builds stay as they are.',
        language: 'Interface language',
        langRu: 'Русский',
        langEn: 'English',
        langZh: '中文',
        hostUnreachable: 'Cannot reach the DSH Forge host: {message}',
        tabBuilds: 'Builds',
        tabAi: 'AI editor',
        tabCatalog: 'Catalog',
        tabSettings: 'Settings',
        buildsCount: '{count} builds · {path}',
        connecting: 'connecting to the host…',
        unitB: 'B',
        unitKB: 'KB',
        unitMB: 'MB',
        unitGB: 'GB',
        status_ready: 'ready',
        status_broken: 'broken',
        status_building: 'building',
        status_importing: 'importing',
        status_exporting: 'exporting',
      },
      zh: {
        newBuild: '新建构建',
        nameRequired: '请填写构建名称',
        sourceLine: '来源：{source} · {size}',
        sourceDetecting: '正在检测来源…',
    platformNote: '构建基于 Windows x64 的 DeepSeek Harness Desktop。在 {platform} 上，面板、目录和构建库均可正常使用；创建构建时会说明这一限制。',
        namePlaceholder: '构建名称，例如“我的主题”',
        descriptionPlaceholder: '描述（可选）',
        cancel: '取消',
        creating: '正在创建…',
        create: '创建',
        running: '运行中',
        pinned: '已固定',
        buildMeta: '{size} · {files} 个文件 · {id}{integrity}',
        integrityOk: '完整性正常',
        integrityError: '完整性错误',
        lastActivity: '最近：{what}',
        stop: '停止',
        launch: '启动',
        openFolder: '打开文件夹',
        check: '检查',
        restoreAi: '恢复 AI 快照',
        restoreConfirm: '将构建“{name}”恢复到 AI 修改前的最新快照？当前状态也会保存为安全快照。',
        restored: '已恢复 {restored} 个文件，删除 {removed} 个',
        snapshotSaved: '修改前快照：{id}',
        export: '导出',
        duplicate: '复制',
        delete: '删除',
        launchPid: '已启动：pid {pid}',
        stopped: '构建已停止',
        exported: '已导出：{file}',
        duplicated: '已复制：{name}',
        removed: '构建已删除',
        done: '完成',
        importPathOnly: '按路径导入失败：{message}。文件“{file}”尚未导入。',
        imported: '已导入：{name}',
        searchBuilds: '搜索构建',
        importBtn: '导入',
        refreshBtn: '刷新',
        sourceSummary: '来源：{root}{version} · 构建时会检查磁盘空间',
        nothingFound: '没有找到',
        noBuildsYet: '还没有构建',
        tryAnother: '试试其他关键词。',
        firstBuildHint: '创建第一个构建：一个拥有独立代码、数据和进程的应用。',
        copyName: '{name}（副本）',
        deleteConfirm: '删除构建“{name}”？代码和数据都会被删除。',
        openAiEditor: '打开 AI 编辑器',
        aiEditNote: 'AI 修改会写入所选构建的文件，重启构建后生效。',
        needBuild: '请先创建并选择构建',
        noText: '（无文本）',
        errorPrefix: '错误：{message}',
        hintVersion: '版本',
        hintName: '名称',
        hintTheme: '主题',
        hintPanel: '面板',
        hintTool: '工具',
        hintStartup: '自动启动',
        hintModel: '模型',
        hintCustom: '自定义任务',
        buildLabel: '构建',
        noBuildsOption: '— 暂无构建 —',
        whatToAsk: '可以这样问',
        askExamples: '“做一个带绿色点缀的深色主题”“添加笔记面板”“把版本改成 1.1.0”“加一个统计文件夹文件数的工具”。AI 会读取构建文件、修改并列出改动。',
        you: '你',
        thinking: '思考中…',
        aiPlaceholder: '描述要在构建中修改什么…',
        editIn: '正在修改 {name} · Ctrl+Enter 发送',
        chooseBuild: '选择构建',
        cancelRun: '取消',
        working: '处理中…',
        send: '发送',
        catalogSearch: '搜索插件和包',
        scanning: '扫描中…',
        rescan: '重新扫描',
        catalogTitle: '构建目录',
        installLine: '安装：DSH {version} · Node {node} · pnpm {pnpm}',
        countsLine: '应用包：{bundled} · 工具：{tools} · 插槽：{slots} · 配置插件：{plugins}',
        settingsSaved: '设置已保存',
        location: '位置',
        buildsRoot: '构建目录',
        defaultBuildsRoot: '默认：<DSH_HOME>/forge',
        exportDir: '.dshbuild 导出位置',
        exportDirHint: '留空即用户的“下载”文件夹',
        installPath: '已安装的 DeepSeek Harness',
        autoDetected: '自动检测',
        seedProfilePath: '新构建的配置模板',
        defaultProfile: '默认：当前配置',
        copying: '复制',
        copyFramework: '复制外壳 exe 与 dll',
        copyRuntime: '复制内置 Node.js 与 pnpm',
        seedProfile: '复制配置与设置',
        credentialSharing: '共享主安装的访问密钥',
        autoSnapshot: 'AI 修改前创建快照',
        keepBackups: '保留的备份数量',
        maxParallelJobs: '并行操作数',
        saving: '保存中…',
        save: '保存',
        settingsNote: '更改仅影响后续操作，已有构建不变。',
        language: '界面语言',
        langRu: 'Русский',
        langEn: 'English',
        langZh: '中文',
        hostUnreachable: '无法连接 DSH Forge 主机：{message}',
        tabBuilds: '构建',
        tabAi: 'AI 编辑器',
        tabCatalog: '目录',
        tabSettings: '设置',
        buildsCount: '{count} 个构建 · {path}',
        connecting: '正在连接主机…',
        unitB: 'B',
        unitKB: 'KB',
        unitMB: 'MB',
        unitGB: 'GB',
        status_ready: '就绪',
        status_broken: '损坏',
        status_building: '创建中',
        status_importing: '导入中',
        status_exporting: '导出中',
      },
    }

    const LANG_KEY = 'dsh-forge.language'
    const SUPPORTED = ['ru', 'en', 'zh']

    function detectLang() {
      try {
        const saved = window.localStorage.getItem(LANG_KEY)
        if (SUPPORTED.includes(saved)) return saved
      } catch { /* storage is not available */ }
      const raw = typeof navigator === 'undefined' ? '' : String(navigator.languages?.[0] || navigator.language || '')
      const code = raw.toLowerCase()
      if (code.startsWith('ru')) return 'ru'
      if (code.startsWith('zh')) return 'zh'
      return 'en'
    }

    let currentLang = detectLang()
    let DICT = LOCALES[currentLang] || LOCALES.en

    function t(key, vars) {
      const template = DICT[key] ?? LOCALES.en[key] ?? key
      if (!vars) return template
      return template.replace(/\{(\w+)\}/g, (match, name) => (vars[name] === undefined || vars[name] === null ? match : String(vars[name])))
    }

    function setLanguage(lang) {
      currentLang = SUPPORTED.includes(lang) ? lang : detectLang()
      DICT = LOCALES[currentLang] || LOCALES.en
      try { window.localStorage.setItem(LANG_KEY, currentLang) } catch { /* ignore */ }
      return currentLang
    }

    function statusLabel(status) {
      const key = `status_${status}`
      return LOCALES.en[key] ? t(key) : String(status)
    }


    const API = (path) => `api/forge/${path}`

    async function call(path, body) {
      const response = await fetch(API(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
        signal: AbortSignal.timeout(120000),
      })
      let payload = null
      try { payload = await response.json() } catch { payload = null }
      if (!response.ok || payload?.ok === false) {
        const error = new Error(payload?.message || `HTTP ${response.status}`)
        error.code = payload?.code
        throw error
      }
      return payload
    }

    function humanBytes(bytes) {
      if (!bytes) return '—'
      const units = [t('unitB'), t('unitKB'), t('unitMB'), t('unitGB')]
      let value = bytes
      let index = 0
      while (value >= 1024 && index < units.length - 1) { value /= 1024; index += 1 }
      return `${value >= 10 || index === 0 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
    }

    const C = {
      text: 'var(--dsw-alias-label-primary, #f2f3f5)',
      dim: 'var(--dsw-alias-label-secondary, #a0a4ad)',
      border: 'var(--dsw-alias-border-l1, rgba(255,255,255,0.12))',
      border2: 'var(--dsw-alias-border-l2, rgba(255,255,255,0.2))',
      bg: 'var(--dsw-alias-bg-base, #16181c)',
      card: 'var(--dsw-alias-bg-layer-1, #1e2126)',
      card2: 'var(--dsw-alias-bg-layer-2, #262a31)',
      brand: 'var(--dsw-alias-brand-primary, #6aa9ff)',
      error: 'var(--dsw-alias-state-error-primary, #ff6b6b)',
      ok: 'var(--dsw-alias-state-success-primary, #55c77a)',
      warn: 'var(--dsw-alias-state-warn-primary, #f5b544)',
    }

    const S = {
      root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: C.bg, color: C.text, font: '13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif' },
      header: { display: 'flex', alignItems: 'center', gap: 10, padding: '14px 18px 10px' },
      title: { fontSize: 17, fontWeight: 650, letterSpacing: '-0.01em' },
      subtle: { color: C.dim, fontSize: 12 },
      tabs: { display: 'flex', gap: 4, padding: '0 14px', borderBottom: `1px solid ${C.border}` },
      tab: (active) => ({ padding: '8px 12px', borderRadius: '8px 8px 0 0', cursor: 'pointer', border: 'none', background: active ? C.card : 'transparent', color: active ? C.text : C.dim, fontWeight: active ? 600 : 400, borderBottom: active ? `2px solid ${C.brand}` : '2px solid transparent', fontSize: 13 }),
      body: { flex: 1, minHeight: 0, overflow: 'auto', padding: '14px 18px 24px' },
      row: { display: 'flex', alignItems: 'center', gap: 8 },
      toolbar: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, flexWrap: 'wrap' },
      input: { flex: 1, minWidth: 160, background: C.card2, color: C.text, border: `1px solid ${C.border}`, borderRadius: 8, padding: '7px 10px', outline: 'none', font: 'inherit' },
      textarea: { width: '100%', minHeight: 86, resize: 'vertical', background: C.card2, color: C.text, border: `1px solid ${C.border}`, borderRadius: 10, padding: '9px 11px', outline: 'none', font: 'inherit', boxSizing: 'border-box' },
      button: (kind = 'ghost', disabled = false) => ({
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.55 : 1,
        border: `1px solid ${kind === 'primary' ? 'transparent' : C.border2}`,
        background: kind === 'primary' ? C.brand : kind === 'danger' ? 'rgba(255,107,107,0.12)' : 'transparent',
        color: kind === 'primary' ? '#0b1220' : kind === 'danger' ? C.error : C.text,
        borderRadius: 8,
        padding: '6px 11px',
        fontWeight: kind === 'primary' ? 650 : 500,
        fontSize: 12.5,
        whiteSpace: 'nowrap',
      }),
      card: { background: C.card, border: `1px solid ${C.border}`, borderRadius: 12, padding: '12px 14px', marginBottom: 10 },
      chip: (tone) => ({ fontSize: 11, padding: '2px 7px', borderRadius: 999, border: `1px solid ${C.border}`, color: tone || C.dim, background: C.card2 }),
      pre: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', font: '12px/1.5 ui-monospace, "Cascadia Code", Consolas, monospace', margin: 0 },
      banner: (tone) => ({ marginBottom: 10, padding: '8px 11px', borderRadius: 8, fontSize: 12.5, background: tone === 'error' ? 'rgba(255,107,107,0.12)' : 'rgba(85,199,122,0.12)', color: tone === 'error' ? C.error : C.ok, border: `1px solid ${C.border}` }),
    }

    function Icon({ size = 20, active = false }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: active ? C.brand : 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
      },
        h('path', { d: 'M4 7h16v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z' }),
        h('path', { d: 'M4 7l2-4h12l2 4' }),
        h('path', { d: 'M9 12h6' }),
        h('path', { d: 'M9 16h3' }),
      )
    }

    function StatusDot({ status }) {
      const color = status === 'ready' ? C.ok : status === 'broken' ? C.error : status === 'building' || status === 'importing' || status === 'exporting' ? C.warn : C.dim
      return h('span', { style: { width: 7, height: 7, borderRadius: 999, background: color, display: 'inline-block', marginRight: 6 } })
    }

    function JobsStrip({ jobs }) {
      const active = (jobs || []).filter((job) => job.status === 'running' || job.status === 'queued')
      if (active.length === 0) return null
      return h('div', { style: { marginBottom: 12 } }, active.map((job) => h('div', { key: job.id, style: { ...S.card, marginBottom: 8, padding: '9px 12px' } },
        h('div', { style: { ...S.row, justifyContent: 'space-between' } },
          h('span', { style: { fontWeight: 550 } }, job.title),
          h('span', { style: S.subtle }, `${job.percent}%`)),
        h('div', { style: { height: 4, background: C.card2, borderRadius: 999, marginTop: 7, overflow: 'hidden' } },
          h('div', { style: { width: `${job.percent}%`, height: '100%', background: C.brand, transition: 'width .2s' } })),
        h('div', { style: { ...S.subtle, marginTop: 5 } }, `${job.phase}${job.message ? ` · ${job.message}` : ''}`))))
    }

    function CreateForm({ onClose, onDone, source }) {
      const [name, setName] = useState('')
      const [description, setDescription] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')

      const submit = async () => {
        if (!name.trim()) { setError(t('nameRequired')); return }
        setBusy(true)
        setError('')
        try {
          const result = await call('create', { name: name.trim(), description: description.trim() })
          onDone(result.build)
          onClose()
        } catch (error_) {
          setError(error_.message)
        } finally {
          setBusy(false)
        }
      }

      return h('div', { style: { ...S.card, borderColor: C.brand } },
        h('div', { style: { fontWeight: 650, marginBottom: 8 } }, t('newBuild')),
        h('div', { style: { ...S.subtle, marginBottom: 10 } }, source ? t('sourceLine', { source: source.version ? `DSH ${source.version}` : source.root, size: humanBytes(source.described?.bytes || 0) }) : t('sourceDetecting')),
        h('input', { style: { ...S.input, width: '100%', boxSizing: 'border-box', marginBottom: 8 }, placeholder: t('namePlaceholder'), value: name, onChange: (event) => setName(event.target.value), autoFocus: true }),
        h('input', { style: { ...S.input, width: '100%', boxSizing: 'border-box', marginBottom: 10 }, placeholder: t('descriptionPlaceholder'), value: description, onChange: (event) => setDescription(event.target.value) }),
        error ? h('div', { style: S.banner('error') }, error) : null,
        h('div', { style: { ...S.row, justifyContent: 'flex-end' } },
          h('button', { style: S.button('ghost', busy), onClick: onClose, disabled: busy }, t('cancel')),
          h('button', { style: { ...S.button('primary', busy), marginLeft: 8 }, onClick: submit, disabled: busy }, busy ? t('creating') : t('create'))))
    }

    function BuildCard({ build, running, onAction, busy }) {
      const [menu, setMenu] = useState(false)
      return h('div', { style: S.card },
        h('div', { style: { ...S.row, justifyContent: 'space-between', gap: 12 } },
          h('div', { style: { minWidth: 0 } },
            h('div', { style: { ...S.row, gap: 6 } },
              h(StatusDot, { status: build.status }),
              h('span', { style: { fontWeight: 650, fontSize: 14 } }, build.name),
              build.dshVersion ? h('span', { style: S.chip() }, `DSH ${build.dshVersion}`) : null,
              running ? h('span', { style: S.chip(C.ok) }, t('running')) : null,
              build.pinned ? h('span', { style: S.chip(C.warn) }, t('pinned')) : null),
            h('div', { style: { ...S.subtle, marginTop: 3 } }, t('buildMeta', { size: humanBytes(build.bytes), files: build.files || 0, id: build.id, integrity: build.integrity ? ` · ${build.integrity.ok ? t('integrityOk') : t('integrityError')}` : '' })),
            build.history?.length ? h('div', { style: { ...S.subtle, marginTop: 2 } }, t('lastActivity', { what: build.history[0].summary || build.history[0].kind })) : null),
          h('div', { style: S.row },
            h('button', { style: S.button(running ? 'ghost' : 'primary', busy), onClick: () => onAction(build.id, running ? 'stop' : 'launch'), title: running ? t('stop') : t('launch') }, running ? t('stop') : t('launch')),
            h('button', { style: S.button('ghost'), onClick: () => setMenu(!menu) }, '⋯'))),
        menu ? h('div', { style: { ...S.row, flexWrap: 'wrap', marginTop: 10, paddingTop: 10, borderTop: `1px solid ${C.border}` } },
          h('button', { style: S.button(), onClick: () => { setMenu(false); onAction(build.id, 'open') } }, t('openFolder')),
          h('button', { style: S.button(), onClick: () => { setMenu(false); onAction(build.id, 'integrity') } }, t('check')),
          h('button', { style: S.button(), onClick: () => { setMenu(false); if (window.confirm(t('restoreConfirm', { name: build.name }))) onAction(build.id, 'restore') } }, t('restoreAi')),
          h('button', { style: S.button(), onClick: () => { setMenu(false); onAction(build.id, 'export') } }, t('export')),
          h('button', { style: S.button(), onClick: () => { setMenu(false); onAction(build.id, 'duplicate') } }, t('duplicate')),
          h('button', { style: S.button('danger'), onClick: () => { setMenu(false); onAction(build.id, 'remove') } }, t('delete'))) : null)
    }

    function BuildsView({ state, refresh, openAi }) {
      const [query, setQuery] = useState('')
      const [creating, setCreating] = useState(false)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [fileInput] = useState(() => ({ current: null }))

      const builds = state?.builds || []
      const filtered = useMemo(() => {
        const text = query.trim().toLowerCase()
        if (!text) return builds
        return builds.filter((build) => `${build.name} ${build.description || ''} ${build.tags?.join(' ') || ''} ${build.id}`.toLowerCase().includes(text))
      }, [builds, query])

      const act = useCallback(async (id, action, payload) => {
        setBusy(true)
        setError('')
        setNotice('')
        try {
          const result = await call('action', { id, action, payload })
          if (action === 'launch') setNotice(t('launchPid', { pid: result.launch?.pid || '—' }))
          else if (action === 'stop') setNotice(t('stopped'))
          else if (action === 'export') setNotice(t('exported', { file: result.export?.file || result.export?.path || t('done') }))
          else if (action === 'duplicate') setNotice(t('duplicated', { name: result.build?.name || t('done') }))
          else if (action === 'remove') setNotice(t('removed'))
          else if (action === 'restore') setNotice(t('restored', { restored: result.restore?.restored ?? 0, removed: result.restore?.removed ?? 0 }))
          else setNotice(t('done'))
          await refresh()
        } catch (error_) {
          setError(error_.message)
        } finally {
          setBusy(false)
        }
      }, [refresh])

      const importBuild = useCallback(async () => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.dshbuild'
        input.onchange = async () => {
          const file = input.files?.[0]
          if (!file) return
          setBusy(true)
          setError('')
          try {
            // Браузер не отдаёт абсолютный путь: просим сервер взять файл из загрузок.
            const result = await call('action', { id: '', action: 'import', payload: { file: file.name } })
            setNotice(t('imported', { name: result.build?.name || t('done') }))
            await refresh()
          } catch (error_) {
            setError(t('importPathOnly', { message: error_.message, file: file.name }))
          } finally {
            setBusy(false)
          }
        }
        input.click()
      }, [refresh])

      return h('div', null,
        h(JobsStrip, { jobs: state?.jobs }),
        state?.supported === false ? h('div', { style: { ...S.card, marginBottom: 10, fontSize: 12.5 } }, t('platformNote', { platform: state.platform || 'this platform' })) : null,
        error ? h('div', { style: S.banner('error') }, error) : null,
        notice ? h('div', { style: S.banner('ok') }, notice) : null,
        h('div', { style: S.toolbar },
          h('input', { style: S.input, placeholder: t('searchBuilds'), value: query, onChange: (event) => setQuery(event.target.value) }),
          h('button', { style: S.button('primary'), onClick: () => setCreating(true), disabled: busy }, t('newBuild')),
          h('button', { style: S.button(), onClick: importBuild, disabled: busy }, t('importBtn')),
          h('button', { style: S.button(), onClick: refresh }, t('refreshBtn'))),
        creating ? h(CreateForm, { source: state?.source, onClose: () => setCreating(false), onDone: (build) => { if (build) setState((prev) => prev ? { ...prev, builds: [build, ...(prev.builds || []).filter((item) => item.id !== build.id)] } : prev); refresh() } }) : null,
        state?.source && state.source.ok === false ? h('div', { style: S.banner('error') }, state.source.error) : state?.source ? h('div', { style: { ...S.subtle, marginBottom: 10 } }, t('sourceSummary', { root: state.source.root, version: state.source.version ? ` · DSH ${state.source.version}` : '' })) : null,
        filtered.length === 0
          ? h('div', { style: { ...S.card, textAlign: 'center', padding: '28px 12px' } },
              h('div', { style: { fontSize: 15, fontWeight: 600, marginBottom: 4 } }, builds.length ? t('nothingFound') : t('noBuildsYet')),
              h('div', { style: S.subtle }, builds.length ? t('tryAnother') : t('firstBuildHint')))
          : filtered.map((build) => h(BuildCard, {
              key: build.id,
              build,
              running: Boolean(build.running),
              busy,
              onAction: (id, action) => {
                if (action === 'duplicate') {
                  act(id, 'duplicate', { name: t('copyName', { name: build.name }) })
                } else if (action === 'remove') {
                  if (window.confirm(t('deleteConfirm', { name: build.name }))) act(id, 'remove', { purge: true })
                } else if (action === 'export') {
                  act(id, 'export', {})
                } else {
                  act(id, action, {})
                }
              },
            })),
        h('div', { style: { marginTop: 14, display: 'flex', gap: 8, alignItems: 'center' } },
          h('button', { style: S.button(), onClick: () => openAi(builds[0]?.id || '') }, t('openAiEditor')),
          h('span', { style: S.subtle }, t('aiEditNote'))))
    }

    function AiView({ state, initialBuild, refresh }) {
      const [buildId, setBuildId] = useState(initialBuild || state?.builds?.[0]?.id || '')
      const [hint, setHint] = useState('custom')
      const [text, setText] = useState('')
      const [messages, setMessages] = useState([])
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [jobId, setJobId] = useState(null)
      const sourceRef = useRef(null)
      const scrollRef = useRef(null)

      const builds = state?.builds || []
      const build = builds.find((item) => item.id === buildId)

      useEffect(() => {
        if (!buildId && builds.length) setBuildId(builds[0].id)
      }, [builds, buildId])

      useEffect(() => () => { try { sourceRef.current?.close() } catch { /* ignore */ } }, [])

      useEffect(() => {
        const node = scrollRef.current
        if (node) node.scrollTop = node.scrollHeight
      }, [messages])

      const send = useCallback(async () => {
        if (!buildId) { setError(t('needBuild')); return }
        if (!text.trim()) return
        setError('')
        setBusy(true)
        const instruction = text.trim()
        const userMessage = { role: 'user', text: instruction }
        const history = messages.map((message) => ({ role: message.role, text: message.text }))
        setMessages((current) => [...current, userMessage, { role: 'assistant', text: '', steps: [], changed: [], pending: true }])
        setText('')
        try {
          const started = await call('chat/start', {
            buildId,
            messages: [...history, userMessage],
            instruction,
            hint,
          })
          setJobId(started.jobId)
          const source = new EventSource(`${API('chat/events')}?jobId=${encodeURIComponent(started.jobId)}`)
          sourceRef.current = source
          const updateLast = (patch) => setMessages((current) => {
            const copy = current.slice()
            const index = copy.length - 1
            if (index >= 0 && copy[index].role === 'assistant') copy[index] = { ...copy[index], ...patch }
            return copy
          })
          source.onmessage = (event) => {
            let data
            try { data = JSON.parse(event.data) } catch { return }
            if (data.type === 'text') {
              setMessages((current) => {
                const copy = current.slice()
                const index = copy.length - 1
                if (index >= 0 && copy[index].role === 'assistant') copy[index] = { ...copy[index], text: (copy[index].text || '') + data.text }
                return copy
              })
            } else if (data.type === 'tool-start') {
              setMessages((current) => {
                const copy = current.slice()
                const index = copy.length - 1
                if (index >= 0 && copy[index].role === 'assistant') copy[index] = { ...copy[index], steps: [...(copy[index].steps || []), { name: data.name, summary: data.summary, ok: undefined }] }
                return copy
              })
            } else if (data.type === 'tool-result') {
              setMessages((current) => {
                const copy = current.slice()
                const index = copy.length - 1
                if (index >= 0 && copy[index].role === 'assistant') {
                  const steps = [...(copy[index].steps || [])]
                  for (let i = steps.length - 1; i >= 0; i -= 1) {
                    if (steps[i].name === data.name && steps[i].ok === undefined) { steps[i] = { ...steps[i], ok: data.ok }; break }
                  }
                  copy[index] = { ...copy[index], steps }
                }
                return copy
              })
            } else if (data.type === 'snapshot') {
              updateLast({ snapshotId: data.id })
            } else if (data.type === 'final') {
              updateLast({ text: data.text || t('noText'), changed: data.changed || [], pending: false, steps: undefined, snapshotId: data.snapshotId })
              setBusy(false)
              source.close()
              setJobId(null)
              refresh()
            } else if (data.type === 'error') {
              updateLast({ text: t('errorPrefix', { message: data.message }), pending: false })
              setError(data.message)
              setBusy(false)
              source.close()
              setJobId(null)
            } else if (data.type === 'done') {
              source.close()
            }
          }
          source.onerror = () => {
            source.close()
            setBusy(false)
            setJobId(null)
          }
        } catch (error_) {
          setError(error_.message)
          setBusy(false)
          setMessages((current) => current.filter((message) => !message.pending))
        }
      }, [buildId, text, hint, messages, refresh])

      const cancel = useCallback(async () => {
        if (!jobId) return
        try { await call('chat/cancel', { jobId }) } catch { /* ignore */ }
        try { sourceRef.current?.close() } catch { /* ignore */ }
        setBusy(false)
        setJobId(null)
      }, [jobId])

      const hints = [
        ['version', t('hintVersion')],
        ['name', t('hintName')],
        ['theme', t('hintTheme')],
        ['panel', t('hintPanel')],
        ['tool', t('hintTool')],
        ['startup', t('hintStartup')],
        ['model', t('hintModel')],
        ['custom', t('hintCustom')],
      ]

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10, height: '100%', minHeight: 0 } },
        error ? h('div', { style: S.banner('error') }, error) : null,
        h('div', { style: S.toolbar },
          h('span', { style: S.subtle }, t('buildLabel')),
          h('select', {
            style: { ...S.input, flex: '0 1 260px', minWidth: 160 },
            value: buildId,
            onChange: (event) => setBuildId(event.target.value),
          }, builds.length === 0 ? h('option', { value: '' }, t('noBuildsOption')) : builds.map((item) => h('option', { key: item.id, value: item.id }, item.name))),
          build ? h('span', { style: S.chip(build.status === 'ready' ? C.ok : C.warn) }, statusLabel(build.status)) : null,
          build ? h('span', { style: S.subtle }, build.path) : null),
        h('div', { style: { ...S.row, flexWrap: 'wrap' } }, hints.map(([value, label]) => h('button', {
          key: value,
          style: { ...S.button(), background: hint === value ? C.card2 : 'transparent', borderColor: hint === value ? C.brand : C.border2 },
          onClick: () => setHint(value),
        }, label))),
        h('div', { ref: scrollRef, style: { flex: 1, minHeight: 120, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 8, padding: '2px 2px 4px' } },
          messages.length === 0 ? h('div', { style: { ...S.card, color: C.dim } },
            h('div', { style: { fontWeight: 600, color: C.text, marginBottom: 4 } }, t('whatToAsk')),
            h('div', null, t('askExamples'))) : null,
          messages.map((message, index) => h('div', {
            key: index,
            style: { ...S.card, marginBottom: 0, alignSelf: message.role === 'user' ? 'flex-end' : 'stretch', maxWidth: message.role === 'user' ? '85%' : '100%', background: message.role === 'user' ? C.card2 : C.card },
          },
            h('div', { style: { ...S.subtle, marginBottom: 3 } }, message.role === 'user' ? t('you') : 'Forge AI'),
            h('div', { style: S.pre }, message.text || (message.pending ? t('thinking') : '')),
            message.steps?.length ? h('div', { style: { marginTop: 8, display: 'flex', flexDirection: 'column', gap: 3 } }, message.steps.map((step, stepIndex) => h('div', { key: stepIndex, style: { ...S.subtle, fontFamily: 'ui-monospace, Consolas, monospace' } },
              `${step.ok === false ? '✗' : step.ok === true ? '✓' : '…'} ${step.name}${step.summary ? ` · ${step.summary}` : ''}`))) : null,
            message.changed?.length ? h('div', { style: { marginTop: 8, display: 'flex', gap: 4, flexWrap: 'wrap' } }, message.changed.map((file) => h('span', { key: file, style: S.chip(C.brand) }, file))) : null,
            message.snapshotId ? h('div', { style: { ...S.subtle, marginTop: 6 } }, t('snapshotSaved', { id: message.snapshotId })) : null))),
        h('div', null,
          h('textarea', { style: S.textarea, placeholder: t('aiPlaceholder'), value: text, onChange: (event) => setText(event.target.value), onKeyDown: (event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) send() } }),
          h('div', { style: { ...S.row, justifyContent: 'space-between', marginTop: 7 } },
            h('span', { style: S.subtle }, build ? t('editIn', { name: build.name }) : t('chooseBuild')),
            h('div', { style: S.row },
              busy ? h('button', { style: S.button('danger'), onClick: cancel }, t('cancelRun')) : null,
              h('button', { style: { ...S.button('primary', busy || !buildId), marginLeft: 8 }, onClick: send, disabled: busy || !buildId }, busy ? t('working') : t('send'))))))
    }

    function CatalogView({ state }) {
      const [catalog, setCatalog] = useState(null)
      const [error, setError] = useState('')
      const [query, setQuery] = useState('')
      const [loading, setLoading] = useState(false)

      const load = useCallback(async (refresh = false) => {
        setLoading(true)
        setError('')
        try {
          const result = await call('catalog', { refresh })
          setCatalog(result.catalog)
        } catch (error_) {
          setError(error_.message)
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => { load(false) }, [load])

      const plugins = catalog?.profile?.plugins || catalog?.profile || []
      const list = Array.isArray(plugins) ? plugins : []
      const filtered = useMemo(() => {
        const text = query.trim().toLowerCase()
        if (!text) return list.slice(0, 200)
        return list.filter((plugin) => `${plugin.name} ${plugin.version} ${plugin.title || ''}`.toLowerCase().includes(text)).slice(0, 200)
      }, [list, query])

      return h('div', null,
        error ? h('div', { style: S.banner('error') }, error) : null,
        h('div', { style: S.toolbar },
          h('input', { style: S.input, placeholder: t('catalogSearch'), value: query, onChange: (event) => setQuery(event.target.value) }),
          h('button', { style: S.button(), onClick: () => load(true), disabled: loading }, loading ? t('scanning') : t('rescan'))),
        catalog ? h('div', { style: { ...S.card, marginBottom: 12 } },
          h('div', { style: { fontWeight: 650, marginBottom: 6 } }, t('catalogTitle')),
          h('div', { style: S.subtle }, t('installLine', { version: catalog.installation?.version || '—', node: catalog.installation?.nodeVersion || '—', pnpm: catalog.installation?.pnpmVersion || '—' })),
          h('div', { style: S.subtle }, t('countsLine', { bundled: catalog.bundled?.length ?? '—', tools: catalog.tools?.length ?? '—', slots: catalog.slots?.length ?? '—', plugins: list.length })),
          catalog.notes?.length ? h('div', { style: { ...S.subtle, marginTop: 6 } }, catalog.notes.join(' ')) : null) : null,
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 8 } },
          filtered.map((plugin, index) => h('div', { key: `${plugin.name}-${index}`, style: { ...S.card, marginBottom: 0, padding: '9px 11px' } },
            h('div', { style: { fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis' } }, plugin.title || plugin.name),
            h('div', { style: S.subtle }, `${plugin.name}${plugin.version ? ` · ${plugin.version}` : ''}`)))))
    }

    function SettingsView({ state, refresh, onLang }) {
      const [form, setForm] = useState({})
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')

      useEffect(() => { setForm(state?.settings || {}) }, [state])

      const field = (key, label, placeholder, type = 'text') => h('label', { style: { display: 'block', marginBottom: 10 } },
        h('div', { style: { ...S.subtle, marginBottom: 4 } }, label),
        h('input', {
          type,
          style: { ...S.input, width: '100%', boxSizing: 'border-box' },
          placeholder,
          value: form[key] ?? '',
          onChange: (event) => setForm({ ...form, [key]: type === 'number' ? Number(event.target.value) : event.target.value }),
        }))

      const toggle = (key, label) => h('label', { style: { ...S.row, marginBottom: 8, cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: form[key] !== false, onChange: (event) => setForm({ ...form, [key]: event.target.checked }) }),
        h('span', { style: { marginLeft: 6 } }, label))

      const save = async () => {
        setBusy(true)
        setError('')
        setNotice('')
        try {
          await call('settings', form)
          setNotice(t('settingsSaved'))
          await refresh()
        } catch (error_) {
          setError(error_.message)
        } finally {
          setBusy(false)
        }
      }

      return h('div', { style: { maxWidth: 640 } },
        error ? h('div', { style: S.banner('error') }, error) : null,
        notice ? h('div', { style: S.banner('ok') }, notice) : null,
        h('div', { style: S.card },
          h('div', { style: { fontWeight: 650, marginBottom: 10 } }, t('location')),
          field('buildsRoot', t('buildsRoot'), state?.paths?.buildsRoot || t('defaultBuildsRoot')),
          field('exportDir', t('exportDir'), state?.paths?.exports || t('exportDirHint')),
          field('installPath', t('installPath'), t('autoDetected')),
          field('seedProfilePath', t('seedProfilePath'), t('defaultProfile')),
          h('div', { style: S.subtle }, `DSH_HOME: ${state?.paths?.dshHome || '—'}`)),
        h('div', { style: S.card },
          h('div', { style: { fontWeight: 650, marginBottom: 10 } }, t('copying')),
          toggle('copyFramework', t('copyFramework')),
          toggle('copyRuntime', t('copyRuntime')),
          toggle('seedProfile', t('seedProfile')),
          toggle('credentialSharing', t('credentialSharing')),
          toggle('autoSnapshot', t('autoSnapshot')),
          field('keepBackups', t('keepBackups'), '3', 'number'),
          field('maxParallelJobs', t('maxParallelJobs'), '1', 'number')),
        h('div', { style: S.card },
          h('div', { style: { fontWeight: 650, marginBottom: 10 } }, t('language')),
          h('select', {
            style: { ...S.input, width: '100%', boxSizing: 'border-box' },
            value: currentLang,
            onChange: (event) => onLang?.(event.target.value),
          }, SUPPORTED.map((value) => h('option', { key: value, value }, t(value === 'ru' ? 'langRu' : value === 'en' ? 'langEn' : 'langZh'))))),
        h('div', { style: S.row },
          h('button', { style: S.button('primary', busy), onClick: save, disabled: busy }, busy ? t('saving') : t('save')),
          h('span', { style: { ...S.subtle, marginLeft: 10 } }, t('settingsNote'))))
    }

    function ForgePanel() {
      const [state, setState] = useState(null)
      const [tab, setTab] = useState('builds')
      const [error, setError] = useState('')
      const [aiBuild, setAiBuild] = useState('')
      const [, setLangTick] = useState(0)
      const mountedRef = useRef(true)

      const refresh = useCallback(async () => {
        try {
          const result = await call('state', {})
          if (mountedRef.current) { setState(result); setError('') }
        } catch (error_) {
          if (mountedRef.current) setError(t('hostUnreachable', { message: error_.message }))
        }
      }, [])

      useEffect(() => {
        mountedRef.current = true
        refresh()
        const timer = setInterval(refresh, 5000)
        return () => {
          mountedRef.current = false
          clearInterval(timer)
        }
      }, [refresh])

      const openAi = useCallback((buildId) => {
        setAiBuild(buildId || '')
        setTab('ai')
      }, [])

      const tabs = [['builds', t('tabBuilds')], ['ai', t('tabAi')], ['catalog', t('tabCatalog')], ['settings', t('tabSettings')]]

      return h('div', { style: S.root },
        h('div', { style: S.header },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, borderRadius: 9, background: C.card2, color: C.brand } }, h(Icon, { size: 19, active: true })),
          h('div', null,
            h('div', { style: S.title }, 'DSH Forge'),
            h('div', { style: S.subtle }, state ? t('buildsCount', { count: state.builds?.length || 0, path: state.paths?.buildsRoot || '' }) : t('connecting')))),
        h('div', { style: S.tabs }, tabs.map(([value, label]) => h('button', { key: value, style: S.tab(tab === value), onClick: () => setTab(value) }, label))),
        h('div', { style: S.body },
          error ? h('div', { style: S.banner('error') }, error) : null,
          tab === 'builds' ? h(BuildsView, { state, refresh, openAi }) : null,
          tab === 'ai' ? h(AiView, { state, initialBuild: aiBuild, refresh }) : null,
          tab === 'catalog' ? h(CatalogView, { state }) : null,
          tab === 'settings' ? h(SettingsView, { state, refresh, onLang: (value) => { setLanguage(value); setLangTick((tick) => tick + 1) } }) : null))
    }

    const inject = ['slots']

    function apply(ctx) {
      if (!ctx?.slots || typeof ctx.slots.inject !== 'function' || typeof ctx.slots.register !== 'function') {
        console.warn('[dsh-forge] slots service is unavailable, the panel was not registered')
        return
      }
      try {
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: 'dsh-forge', order: 25, label: () => 'DSH Forge' },
          Icon,
        ))
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'dsh-forge' }, ForgePanel))
      } catch (error) {
        console.warn('[dsh-forge] panel registration failed:', error)
      }
    }

    return { inject, apply, __i18n: { LOCALES, t, setLanguage, current: () => currentLang } }
  },
})
