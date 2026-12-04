# DSH Forge

Independent **DeepSeek Harness** builds, right inside DeepSeek Harness: a build is
a real folder with its own application code, its own `data` directory and its own
window. Start it next to the installation you are using, change its code by hand
or with the built-in AI editor, and keep the original DSH untouched.

## What it does

- **Creates builds.** Unpacks `resources\app` of the installed DSH, copies the
  Electron framework and runtime (hard links when possible), seeds a profile, and
  writes a manifest. About 1.3 GB and 20–30 seconds per build.
- **Launches and stops them.** Each build is a separate process with
  `DSH_HOME=<build>\data`, a clean DSH environment and its own launch log.
- **Edits code with an AI agent.** Six tools (`list_files`, `read_file`,
  `write_file`, `edit_file`, `find_text`, `run_command`) confined to the selected
  build. Text and tool calls stream into the panel; every touched file is
  snapshotted first.
- **Keeps a library.** Search, tags, notes, pinning, duplication, renaming,
  SHA-256 integrity check, snapshots, rotating backups, trash, and `.dshbuild`
  ZIP archives for moving a build to another machine.
- **Shows what is installed.** DSH and runtime version, bundled packages, host
  tools, client slots, profile plugins.

## Requirements

- **Windows 10/11 x64** and DSH Desktop. The plugin installs and opens on other
  platforms — panel, catalog and library work — and creating a build explains
  that Windows is required instead of failing silently.
- **DSH `>= 0.2.1-rc.1`, no upper bound.** The host uses only the long-stable
  contracts (`webServer`, `tools`, `llm`) with optional-service guards, and the
  browser bundle depends on no particular UI package — if the `slots` service is
  missing it logs a warning and stays inert instead of breaking the page.
- **~1.3 GB free disk space per build** (the application directory is about
  450 MB and is unpacked so it can be edited).
- The AI editor uses **the model configured in DSH** — no extra API key. Without
  an `llm` service it reports `LLM_UNAVAILABLE`; manual work still works.

## Getting started

1. Open the **DSH Forge** panel in the sidebar (reload the window after
   installing — client bundles load with the page document).
2. **Builds → New build**, then **Launch**.
3. **AI editor → pick the build → pick a scenario → describe the task**, for
   example: *"Bump the version in resources\app\package.json to 0.3.0 and rename
   the window to Nightly."*

## Safety and privacy

- Everything is local: no telemetry, no analytics, no network calls of its own.
- The HTTP bridge lives on DSH's authenticated web server and rejects
  non-loopback requests.
- Copying the source profile's credentials is **off by default**.
- Builds never update themselves (`app-update.yml` is not written), so a build
  cannot silently turn into the stock DSH.
- AI edits are snapshotted before they happen; restore is one click.
- Deleting a build moves it to the trash folder.

## Languages

The interface ships in **Russian, English and Chinese**; the language switch is in
the panel's Settings tab, and the plugin description follows the DSH locale.

## Links

- [README](https://github.com/LabrotWOW/dsh-forge#readme) · [Русский](https://github.com/LabrotWOW/dsh-forge/blob/main/README.ru.md) · [中文](https://github.com/LabrotWOW/dsh-forge/blob/main/README.zh.md)
- [Architecture](https://github.com/LabrotWOW/dsh-forge/blob/main/docs/ARCHITECTURE.md)
- [Marketplace notes](https://github.com/LabrotWOW/dsh-forge/blob/main/docs/MARKET.md)
- [Changelog](https://github.com/LabrotWOW/dsh-forge/blob/main/CHANGELOG.md) · [MIT license](https://github.com/LabrotWOW/dsh-forge/blob/main/LICENSE)
