/**
 * Промпты ИИ-редактора DSH Forge.
 *
 * Здесь нет обращений к сети и нет зависимостей от DSH: чистые функции,
 * которые собирают system-сообщение и описания инструментов. Так их можно
 * проверять обычным node без окружения Harness.
 */

export const AGENT_TOOLS = [
  {
    name: 'list_files',
    description: 'List files and directories inside the build directory. Returns one path per line, directories end with "/".',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory relative to the build root. Default ".".' },
        depth: { type: 'integer', description: 'How deep to descend, 1-6. Default 3.' },
        limit: { type: 'integer', description: 'Maximum entries to return, default 400.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'read_file',
    description: 'Read a UTF-8 text file from the build. Returns numbered lines so you can quote them exactly.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path relative to the build root.' },
        offset: { type: 'integer', description: 'First line to return, 1-based. Default 1.' },
        limit: { type: 'integer', description: 'Maximum lines, default 400, max 2000.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
  },
  {
    name: 'write_file',
    description: 'Create or fully replace a text file in the build. Parent directories are created automatically.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path relative to the build root.' },
        content: { type: 'string', description: 'Full new UTF-8 content.' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
  },
  {
    name: 'edit_file',
    description: 'Replace one exact literal fragment of a text file. Fails when the fragment is absent or ambiguous (unless replaceAll is true).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path relative to the build root.' },
        old_text: { type: 'string', description: 'Exact existing fragment, without line numbers.' },
        new_text: { type: 'string', description: 'Replacement text. Empty string deletes the fragment.' },
        replace_all: { type: 'boolean', description: 'Replace every occurrence. Default false.' },
      },
      required: ['path', 'old_text', 'new_text'],
      additionalProperties: false,
    },
  },
  {
    name: 'find_text',
    description: 'Search text files of the build for a literal or regular expression and return matching lines with numbers.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Text or regular expression to look for.' },
        path: { type: 'string', description: 'Directory to search, default ".".' },
        glob: { type: 'string', description: 'Optional file name filter, for example "*.js".' },
        regex: { type: 'boolean', description: 'Treat query as a JavaScript regular expression.' },
        limit: { type: 'integer', description: 'Maximum matches, default 80, max 400.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'run_command',
    description: 'Run a shell command inside the build directory (PowerShell on Windows). Use it to run tests or inspect the project, not to install software.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Command line.' },
        cwd: { type: 'string', description: 'Working directory relative to the build root, default ".".' },
        timeout_ms: { type: 'integer', description: 'Timeout, default 120000, max 600000.' },
      },
      required: ['command'],
      additionalProperties: false,
    },
  },
];

const RULES = [
  'Ты работаешь внутри одной папки сборки DeepSeek Harness (DSH Forge). Сборка — копия установленного приложения; все изменения живут в ней и никогда не касаются оригинала.',
  'Прежде чем менять файл — прочитай его. Для точечных правок используй edit_file, для новых файлов write_file.',
  'Пути всегда относительные от корня сборки. Абсолютные пути вне сборки запрещены и будут отклонены.',
  'Не запускай установку пакетов, не трогай системные каталоги, не пытайся обновлять оригинальный DSH.',
  'Если задача неоднозначна, выбери разумный вариант и коротко объясни его в ответе, а не задавай вопросы.',
  'После правок, если это уместно, запусти проверку (node --check, тестовый скрипт) через run_command и сообщи результат.',
  'Отвечай по-русски, коротко и по делу. В конце перечисли изменённые файлы и что именно изменено.',
];

const STATIC_NAMES = ['resources/app/package.json', 'resources/app/lib/main.js', 'resources/app/dsh/package.json', 'resources/app/dsh/desktop-runtime.json'];

function renderFileList(staticFiles) {
  const items = staticFiles?.length ? staticFiles : STATIC_NAMES;
  return items.map((item) => `- ${item}`).join('\n');
}

export function buildSystemPrompt({ build, staticFiles } = {}) {
  const lines = [
    'Ты — инженер-редактор DSH Forge: правишь код отдельной сборки DeepSeek Harness по просьбе её владельца.',
    '',
    '## Правила',
    ...RULES.map((rule) => `- ${rule}`),
    '',
    '## Как устроена сборка',
    '- resources/app — распакованное приложение Electron (package.json, lib/main.js, dsh/, renderer/, node_modules/).',
    '- resources/runtime — встроенные Node.js и pnpm этой сборки.',
    '- data — домашний каталог DSH (DSH_HOME): профили, настройки, сессии.',
    '- <Имя>.exe и служебные dll/пакеты — оболочка Electron.',
    '',
    '## Где что менять',
    '- Редактируй файлы в resources/app — именно их читает сборка при запуске.',
    '- app.asar в этой сборке заменён каталогом resources/app: правки в файлах видны сразу после перезапуска.',
    '- resources/app-update.yml удалён: автообновление отключено, сборка не вернётся к исходной версии.',
    '- Уникальные name/productName в resources/app/package.json изолируют данные сборки от основной установки.',
    '',
    '## Известные файлы',
    renderFileList(staticFiles),
  ];
  if (build?.name) lines.splice(1, 0, `Сборка: ${build.name}${build.version ? ` (DSH ${build.version})` : ''}.`);
  return lines.join('\n');
}

export const BUILD_HINTS = {
  version: 'Поменяй отображаемую версию сборки. Правь resources/app/package.json (поле version) и, если есть, resources/app/dsh/package.json.',
  name: 'Переименуй сборку. Правь dshForge.buildName в resources/app/package.json и dsh-forge-build.json. ВАЖНО: name и productName оставь латиницей (dsh-forge-...), иначе Electron не запустится: из productName строится путь %APPDATA%. Отображаемое имя — только в buildName и в заголовке окна/ярлыке.',
  theme: 'Добавь тему оформления. Посмотри, как устроены стили в resources/app/renderer и в плагинах профиля (data/profiles/desktop), затем добавь тему согласованно и проверь, что она подхватывается.',
  panel: 'Добавь панель или экран. Найди, как регистрируются панели в resources/app/dsh/node_modules/@deepseek-ai/dsh-web-app (слоты sidebar.panellist и main), и встрой новую панель по тем же правилам.',
  tool: 'Добавь инструмент, доступный ассистенту. Изучи регистрацию инструментов в resources/app/dsh/node_modules/@deepseek-ai/dsh-tools и добавь инструмент в подходящем месте.',
  startup: 'Сделай плагин, который выполняется при старте DSH. Изучи формат плагинов (cordis.patch.yml, export function apply) и добавь стартовый плагин в профиль сборки (data/profiles/desktop).',
  model: 'Добавь провайдера модели. Изучи llm-адаптеры в resources/app/dsh/node_modules и настройки провайдеров, затем добавь провайдера без поломки существующих.',
  custom: '',
};

export function buildUserPrompt({ hint, instruction }) {
  const parts = [];
  if (hint && BUILD_HINTS[hint]) parts.push(BUILD_HINTS[hint]);
  parts.push(instruction);
  return parts.filter(Boolean).join('\n\n');
}
