# Changelog

All notable changes to DSH Forge are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [1.0.1] — 2026-12-04

### Changed

- Export now saves `.dshbuild` archives to the user's Downloads folder instead of
  a hidden `forge\exports` directory, so the file is where people look for it.
  The new `exportDir` setting overrides the destination when a different folder
  is wanted; the panel shows the exact path after every export.

### Added

- `test/export.test.mjs`: downloads-folder resolution (Electron shell path,
  localised folder names, `XDG_DOWNLOAD_DIR`, missing folders) and the
  `exportDir` override.

## [1.0.0] — 2026-12-04

First public release.

### Added

- Independent builds: a build is a complete copy of the installed DSH
  (`resources\app` unpacked, `resources\runtime`, Electron framework files,
  its own `data` directory as `DSH_HOME`) that runs as a separate process and
  does not depend on the installation it was created from.
- Launch, stop and open-folder actions, launch logs and `launch-forge.cmd` /
  `launch-forge.ps1` launchers that survive external tooling.
- Library: search, status filters, pinning, tags, notes, duplication,
  renaming, SHA-256 integrity check, AI edit history, trash.
- AI editor: scenario chips (version, name, theme, panel, tool, autostart,
  model, custom task), streaming progress over SSE, changed-files list,
  cancellation, automatic snapshots before edits.
- Agent tools (also callable from the DSH assistant): `forge_list_builds`,
  `forge_create_build`, `forge_launch_build`, `forge_build_action`,
  `forge_restore_snapshot`, `forge_modify_build`.
- `.dshbuild` export/import (ZIP with `manifest.json`, format `dsh.build`).
- Local HTTP bridge under `/api/forge/` restricted to loopback requests.
- Catalog: installed DSH version, runtime, bundled packages, host tools,
  client slots and profile plugins.
- Localization: Russian, English and Chinese (interface and plugin metadata),
  language switch in Settings.
- Compatibility guards: the host works without the `tools` service, the
  bridge is optional, the client degrades gracefully when `slots` is missing.
- Validation script and test suite that run without a browser or a running DSH.

### Compatibility

- DeepSeek Harness >= 0.2.1-rc.1 (no upper bound).
- Windows 10/11 x64 for builds. On other platforms the panel, catalog and
  library work and build creation returns an explanatory message.
