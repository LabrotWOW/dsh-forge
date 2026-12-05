![DSH Forge](assets/banner.png)

# DSH Forge

**Independent DeepSeek Harness builds — with their own code, data and AI editor.**

[Русский](README.ru.md) · [中文](README.zh.md) · [Architecture](docs/ARCHITECTURE.md) · [For the marketplace](docs/MARKET.md) · [Changelog](CHANGELOG.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![DSH](https://img.shields.io/badge/DeepSeek%20Harness-%3E%3D0.2.1--rc.1-4f8cff)](https://github.com/deepseek-ai)
[![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078d4)](#requirements)
[![Languages](https://img.shields.io/badge/languages-ru%20%7C%20en%20%7C%20zh-2f9e44)](#languages)

DSH Forge is a DeepSeek Harness plugin that turns the installed application into
a small forge: it creates **physical copies of DSH** — a build is a real folder
with its own application code, its own `data` directory and its own window. Change
the code of a build, launch it next to the original, break it, restore it. The
original installation is never touched.

A build can be edited by hand or by the built-in **AI editor**: describe the task
in plain language, and the assistant reads the build's files, edits them and runs
checks in that build's directory.

![The library: one independent build, launched and running next to the original](docs/screenshots/builds.png)

The AI editor works inside the selected build only: it reads the build's own
`resources\app`, edits the theme, a panel or a tool, then runs checks and reports
the files it changed.

![The AI editor: a request in plain language, the tool trace, and the files it touched](docs/screenshots/ai-editor.png)

---

## Features

| | |
| --- | --- |
| **Independent builds** | A build is a complete DSH: unpacked `resources\app`, `resources\runtime`, the Electron framework, plus its own `data` used as `DSH_HOME`. It does not resolve anything from the installation it came from. |
| **Launch and stop** | Each build runs as a separate process with a clean DSH environment and a log in `<build>\.forge\launch.log`. Stop, open folder and launchers are included. |
| **AI editor** | Scenario chips (version, name, theme, panel, tool, autostart, model, custom task) and a streaming chat with the tools: read, list, search, write, edit and run commands — inside the selected build only. |
| **Library** | Search, pin, tags and notes, duplication, renaming, integrity check (SHA-256 from the build manifest), edit history, trash. |
| **Safety nets** | Automatic snapshots of every file the AI is about to change, one-click restore, backups rotation, and `.dshbuild` archives for moving a build to another machine. |
| **Localization** | Russian, English and Chinese out of the box; language switch in Settings. |
| **No build step** | Pure ESM with zero runtime dependencies. Installing the plugin never runs a compiler, a bundler or lifecycle scripts. |

## Requirements

- **Windows 10/11 x64** — builds reuse the Electron framework and the runtime of
  the installed DSH, so Forge must run inside DSH Desktop on Windows. On other
  platforms the plugin installs and opens: the panel, the catalog and the library
  work, and creating a build returns a readable message that explains the limit
  instead of failing silently.
- **DeepSeek Harness `>= 0.2.1-rc.1`** — no upper bound. The host uses only long
  stable contracts (`webServer`, `tools`, `llm`) and optional-service guards, so
  newer DSH releases keep working; see [Compatibility](#compatibility).
- **Free disk space**: about **1.3 GB per build**. The Electron framework and the
  runtime are hard-linked when the destination is on the same volume; the
  application directory is unpacked (about 450 MB).
- The AI editor uses the language model **already configured in DSH** — no extra
  API key, no separate account. Without an `llm` service the editor reports
  `LLM_UNAVAILABLE` and the manual workflow still works.

## Install

### From the plugin catalog (recommended)

Open **Plugins → Add plugin** in DSH and paste the repository URL:

```
https://github.com/LabrotWOW/dsh-forge
```

or install from a terminal:

```powershell
dsh plugin --profile web add github:LabrotWOW/dsh-forge
```

Reload the DSH window afterwards — client plugins are loaded when the page
starts. A **DSH Forge** icon appears in the left sidebar.

### From a local folder (development)

Point **Plugins → Add plugin** at the folder that contains `package.json` with
`dsh.bundle.patch`, or install the folder directly:

```powershell
dsh plugin --profile web add C:\path\to\dsh-forge
```

The repository root **is** the plugin package: no `npm install`, no build script,
no generated bundle.

## Quick start

1. Open the **DSH Forge** panel in the sidebar.
2. **Builds → New build**: give it a name and an optional description. Forge
   picks the installed DSH, unpacks the application, copies the runtime, seeds a
   profile and writes the build manifest. This takes about 20–30 seconds.
3. Click **Launch**. A separate DSH window opens — it has its own profile,
   sessions, storages and settings; the original DSH is untouched.
4. **AI editor → pick the build → pick a scenario → describe the task.**
   For example: *"Bump the version in resources\app\package.json to 0.3.0 and
   rename the window to Nightly"*. Watch the tool calls, review the changed
   files, then launch the build again.
5. Broke something? **Integrity → restore snapshot**, or export the build as
   `.dshbuild` before experimenting. The archive lands in your Downloads folder;
   the panel shows the full path after the export, and Settings can point it
   somewhere else.

## What a build contains

| Path | Purpose |
| --- | --- |
| `<Name>.exe`, `*.dll`, `locales\` | Electron framework (hard-linked from the installation when possible) |
| `resources\runtime\` | Node.js and pnpm used by DSH |
| `resources\app\` | The application itself: `lib\main.js`, `dsh\`, `renderer\` |
| `resources\app-update.yml` | **Removed on purpose:** a build never updates itself into the stock DSH |
| `data\` | The build's `DSH_HOME`: profile, sessions, storages, credentials |
| `dsh-forge-build.json` | Forge manifest: id, source version and hash, settings, counters |
| `launch-forge.cmd`, `launch-forge.ps1` | Launchers with the correct `DSH_HOME`, independent of Forge |
| `.forge\launch.log` | Last launch output |
| `.forge\snapshots\` | Snapshots of files before AI edits |
| `.forge\backups\` | Rotating copies of edited files |

The application name in `resources\app\package.json` is always ASCII: Electron
derives `%APPDATA%\<name>` from it and cannot start with non-ASCII paths. The
human-readable name lives in `dshForge.buildName`, so you can call a build
«Ночная сборка» while its directory stays `night-build`.

## AI editor

The editor is a small agent loop over the LLM service of DSH:

- The system prompt describes the build layout and the rules: read before edit,
  stay inside the build, do not install packages, run checks with `run_command`.
- Six tools: `list_files`, `read_file`, `write_file`, `edit_file`, `find_text`,
  `run_command`. Every path is resolved inside the build; `..` escapes and
  absolute paths outside are rejected.
- Up to 24 model steps per task. Text and reasoning stream to the panel over
  Server-Sent Events; tool calls are shown with their status.
- Every file the model writes or edits is snapshotted first; restore is one
  click in the build card.
- `run_command` runs `pwsh -NoProfile -NonInteractive -Command` in the build
  directory with a timeout (120 s by default). Output is captured through a
  temporary file, so it works even when the sandbox forbids pipes.

The same agent is exposed to the DSH assistant as tools, so you can ask DSH
itself: *"Create a Forge build named demo and change its window title"*.

## HTTP API

All routes live under `/api/forge/` on the DSH web server and accept requests
from loopback only:

| Route | Method | Purpose |
| --- | --- | --- |
| `state` | GET/POST | Builds, jobs, settings, runtime state |
| `create`, `duplicate` | POST | Create or copy a build |
| `action` | POST | `launch`, `stop`, `open`, `integrity`, `update`, `remove`, `export`, `import`, `trash`, `restore`, `snapshot` |
| `catalog` | POST | Installed DSH, bundled packages, tools, slots |
| `settings` | POST | Read or save settings |
| `files`, `file`, `file/write` | POST | Browse and edit build files |
| `chat/start`, `chat/cancel` | POST | Run or cancel an AI task |
| `chat/events` | GET | SSE stream of an AI task |
| `llm/probe`, `routes` | POST | Check the model route and list available models |

The bridge is optional: if the `webServer` service is missing, the plugin still
registers its panel and tools and logs a warning instead of crashing.

## Compatibility

- The package declares `engines.dsh: ">=0.2.1-rc.1"` and has **no upper bound**.
  Nothing in the manifest is version-pinned to a DSH release.
- Host: every integration point is optional — `inject` is conditional, `ctx.get`
  results are checked, and missing services degrade to a readable status.
- Client: `inject: []` — the panel does not depend on a particular UI package.
  Slot registration is guarded; without `slots` the bundle logs a warning and
  stays inert instead of throwing during page start.
- Builds are made from the DSH that is **actually installed**, so they inherit
  its versions of Node, pnpm and packages.
- DSH changes its internal APIs between releases. Forge confines that risk to
  the code it copies, not to the plugin: if a future DSH renames a service, the
  plugin reports the missing service and keeps the rest working.

## Data and privacy

- Everything is local. Forge has no telemetry, no analytics and no network
  calls of its own; the AI editor talks to the model through DSH's LLM service.
- The HTTP bridge listens behind DSH's authenticated web server and rejects
  non-loopback requests.
- Builds keep their own credentials. Copying the source credentials is **off by
  default** and is a separate setting.
- Deleting a build from the panel moves it to the trash folder; nothing is
  removed irreversibly without an explicit action.
- Snapshots and backups are stored inside the build, not in the plugin folder.

## Development

```
node test\tools.test.mjs    # file tools: path guards, read/write/edit/search, run_command
node test\host.test.mjs     # routes, settings, tool schemas, guards
node test\client.test.mjs   # client bundle, slot registration, dictionaries
node scripts\validate.mjs   # manifest, locales, files, syntax, no absolute paths
```

Run each file separately: `node --test` over a directory is blocked in some
sandboxed environments (spawn pipes are disabled), while a plain file run works.

Layout:

```
lib/            host plugin, build engine, AI agent, browser client
locale/         ru, en, zh — plugin metadata and UI dictionary
test/           node:test suites with fakes, no browser required
scripts/        validate.mjs
docs/           architecture, marketplace notes, screenshots
assets/         icon and banner
cordis.patch.yml
```

## Troubleshooting

**The panel is missing.** Reload the DSH window once after installing or
updating the plugin: client bundles are loaded when the page document starts.

**"Cannot reach the host".** The panel loads but the bridge is not answering.
Check that the plugin is enabled on the **Plugins** page and reload the page;
older plugin versions returned `405` for the panel's requests, which is fixed
in 1.0.0.

**The build does not launch.** Open `<build>\.forge\launch.log`. A common cause
is an antivirus lock on the freshly copied `*.exe`; wait a few seconds and
retry, or add the build folder to exclusions.

**Disk space.** A build is about 1.3 GB. Hard links are used only on the same
volume; copying to another disk duplicates the framework files.

**`.dshbuild` export fails on huge builds.** The archive is classic ZIP (no
ZIP64), so a single archive must stay below 4 GiB.

## License

[MIT](LICENSE). DeepSeek Harness itself is a separate product with its own
license; DSH Forge only operates the copy that is already installed on your
machine.
