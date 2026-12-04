# Architecture

DSH Forge is a DeepSeek Harness plugin with two halves: a **host plugin** that
runs inside the DSH main process and a **web client** that renders the panel in
the DSH window. There is no separate service, no native module and no build
step — the repository is the package.

```
dsh-forge/
├── package.json          npm manifest + dsh.bundle/dsh.client fields
├── cordis.patch.yml      insert entry that activates lib/index.js
├── lib/
│   ├── index.js          host plugin: services, HTTP bridge, agent tools
│   ├── builds.js         build lifecycle: create, launch, stop, export, import
│   ├── asar.js           minimal ASAR reader (unpack without Electron)
│   ├── zip.js            classic ZIP reader/writer for .dshbuild
│   ├── registry.js       builds.json, settings, history, trash, backups
│   ├── jobs.js           sequential job queue with progress events
│   ├── catalog.js        what is installed: DSH, runtime, tools, slots
│   ├── source.js         locating the DSH installation to copy from
│   ├── fsutil.js         copy/hardlink/hash helpers
│   ├── agent.js          AI editor loop over ctx.get('llm')
│   ├── prompt.js         system prompt + tool schemas
│   ├── snapshot.js       file snapshots and safe restore
│   ├── tools-run.js      sandboxed file/command tools
│   └── client.js         browser bundle (window.__ModuleLoader__)
├── locale/               ru/en/zh plugin metadata
├── test/                 node:test suites
└── scripts/validate.mjs  pre-publication checks
```

## Host plugin

`lib/index.js` exports `apply(ctx, config)`. It does not require any DSH
release-specific API:

- `ctx.inject(['webServer'], …)` registers the HTTP bridge. If the service is
  absent the plugin logs a warning and continues.
- `ctx.inject(['tools'], …)` registers six agent tools. Same optional pattern.
- `ctx.get('llm')` is read lazily on every chat request.
- State is created lazily by `ensureState()` on the first request, so module
  loading stays cheap.

All build operations are serialized through `Jobs`, which emits
`progress`/`done`/`error` events that the panel polls through `state`.

The bridge requires a loopback peer (`127.0.0.1`, `::1`, `localhost`) and only
accepts `POST` for mutating routes; `state` and `installed-sources` accept both
`GET` and `POST` because older and newer clients use different verbs.

## Build pipeline

`Builds.create()` runs these steps as one job:

1. **Locate the source.** `source.js` inspects `process.execPath` and
   `process.resourcesPath`, falling back to configured hints, and validates that
   `resources/app.asar` exists.
2. **Allocate the destination.** `<buildsRoot>/<slug>` with a unique suffix;
   the human name is stored in `dsh-forge-build.json`.
3. **Copy the framework.** `*.exe`, `*.dll`, `*.dat`, `*.pak`, `locales/` and the
   rest of the installation root are hard-linked when the volume allows it and
   copied otherwise.
4. **Copy the runtime.** `resources/runtime` is copied the same way.
5. **Unpack the application.** `asar.js` parses the ASAR header (a Chromium
   `Pickle`: `[u32:4][u32:headerSize][u32:headerSize-4][u32:jsonLength][json]`)
   and writes `resources/app`. The unpacked tree is the build's real, editable
   application code.
6. **Disable self-updates.** `resources/app-update.yml` is deleted, so Electron's
   updater never turns a build back into the stock application.
7. **Isolate Chromium data.** `resources/app/package.json` gets an ASCII
   `name`/`productName` derived from the build id. Electron derives
   `%APPDATA%\<productName>` from it, which is why non-ASCII names are rejected
   before launch.
8. **Seed the profile.** A copy of the current profile (optionally with
   credentials) becomes `data/profiles/desktop`, with Forge itself removed.
9. **Write the manifest and launchers.** `dsh-forge-build.json`,
   `launch-forge.cmd`, `launch-forge.ps1`, `README.forge.md`.

Launching sets `DSH_HOME=<build>/data` and strips parent DSH variables, then
starts `<build>/<Name>.exe` detached with a log file.

## Build isolation

A build resolves everything from its own directory:

- `resources/app/dsh` contains the application code and its `node_modules`;
- `resources/app/dsh/desktop-runtime.json` describes the runtime contract;
- `data` is the only `DSH_HOME`;
- the application `name`/`productName` isolates `%APPDATA%`, caches and GPUCache.

The installation the build was copied from can be deleted or updated without
affecting the build.

## AI editor

`agent.js` is an async generator. Each step calls
`llm.stream({provider, model, system, messages, tools})` and consumes blocks:

- `text-delta` / `reasoning-delta` → UI events;
- `tool-call-delta` + `block-end` → a `tool-call` block;
- `finish` → stop reason.

Tool calls are executed by `tools-run.js`. Every path goes through
`resolveInside(root, path)`, which rejects absolute escapes and `..` traversal.
`run_command` spawns `pwsh` with a temporary-file stdio pair (pipes are blocked
in some sandboxes) and a timeout.

Before a write or edit, `snapshot.js` copies the current file into
`.forge/snapshots/<id>/files/…` and records whether the file existed. Restore
copies the recorded bytes back and deletes files that did not exist before,
after making a `pre-restore-*` safety snapshot.

## Export destination

`builds.exportBuild()` writes `<build id>-<timestamp>.dshbuild` into
`builds.exportsDir`. That getter resolves, in order: the `exportDir` setting,
Electron's `app.getPath('downloads')` (`resolveDownloadsDir()` in `fsutil.js`),
then the usual `Downloads` / `Загрузки` folders under the home directory, and
finally `<home>/Downloads`, which is created on demand. Import accepts any
`.dshbuild` path, so archives can be moved between machines freely.

## Client bundle

`lib/client.js` is a browser artifact, not an npm module:

```js
window.__ModuleLoader__.load({
  id: 'dsh-forge',
  factory(require) {
    const React = require('react')
    // …
    return { inject: ['slots'], apply(ctx) { /* register slots */ } }
  },
})
```

`apply` registers the sidebar icon and the main panel with the same id
(`dsh-forge`). It is wrapped in a guard: without the `slots` service it logs a
warning instead of throwing, which keeps page startup safe on DSH releases that
change slot registration.

The UI keeps a single `state` snapshot, refreshed every five seconds and after
every action. All strings come from the embedded `LOCALES` dictionary
(ru/en/zh); the language follows `localStorage['dsh-forge.language']` or the
browser locale.

## Compatibility strategy

| Risk | Mitigation |
| --- | --- |
| DSH renames a service | `ctx.inject` + `ctx.get` checks; features degrade, plugin loads |
| UI slot API changes | guarded `apply`, `inject: []`, no dependency on UI packages |
| ASAR format changes | header is validated; any error becomes a readable job error |
| Node/pnpm versions differ | builds use the runtime copied from the installation |
| Marketplace blocks build scripts | zero dependencies, zero lifecycle scripts |
| Long-term bit rot | no native modules, no compiled artifacts, plain ESM |

## Tests

`node:test` suites run without DSH and without a browser:

- `tools.test.mjs` — path guards, read/write/edit/search, command execution;
- `host.test.mjs` — route registration, settings, tool schemas, loopback guard;
- `client.test.mjs` — bundle registration, slot ids, dictionary parity;
- `snapshot.test.mjs` — create, append, restore, safe restore, prune, escapes;
- `scripts/validate.mjs` — manifest, locales, docs, syntax, no local paths.

Run suites as separate files: sandboxed environments may forbid pipes, which
breaks `node --test` over a directory.
