# Listing DSH Forge in the plugin market

The community market index is the repository
[`awesome-dsh-plugin/awesome-dsh-plugin`](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin).
It is a generated list: every plugin is **one YAML file** in `data/plugins/`, and
the READMEs of that repository are regenerated from those files. A submission is
a pull request that adds exactly one file and touches nothing else.

DSH itself consumes the same data as a format-1 index
(`https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json`), so an entry that
is merged here appears in **Plugins → Discover** and in the `dsh-market` plugin.

This document records everything the maintainers check and the exact record to
submit. Nothing here has been submitted yet.

## The record

File name: `LabrotWOW__dsh-forge.yml` (derived from the repository URL —
`owner__repo.yml`; a mismatch fails CI).

```yaml
url: https://github.com/LabrotWOW/dsh-forge
name: LabrotWOW/dsh-forge
category: dev
description:
  en: Creates independent DeepSeek Harness builds with their own code and data, launches them, and edits them with an AI agent or by hand.
  zh: 创建拥有独立代码与数据的 DeepSeek Harness 构建，可启动并通过 AI 代理或手动修改。
icon: https://raw.githubusercontent.com/LabrotWOW/dsh-forge/main/assets/icon.png
```

- `category: dev` — "Development & Runtime" in the generated README. The plugin
  builds and runs application copies, so `dev` is the closest fit; a maintainer
  may re-file it, and that is not a rejection.
- `description.en` is one line, ends with a period, states what the plugin does
  and contains no superlatives. Values with `: ` must be quoted in YAML.
- `description.zh` is optional; leaving it out is explicitly allowed, and a
  maintainer fills it in. Keeping it does not hurt.
- `icon` must be a **raster** image (png/jpg/jpeg/webp) hosted on GitHub, square
  reads best at ~96 px. `assets/icon.png` is 512×512 PNG, used through a
  `raw.githubusercontent.com` URL. Vectors are refused.
- No `npm:` key — the npm mapping is collected from the registry automatically
  and a hand-written one is rejected.
- `tarball:` is only needed when the repository cannot be installed from source.
  This one can: the package has no dependencies and no build step.

## Requirements, and where this repository stands

| Requirement | Status |
| --- | --- |
| `package.json` declares `dsh.bundle.patch` | yes — `dsh.bundle.patch: ./cordis.patch.yml`, and the patch is next to it |
| Real, working code (no placeholder or README-only repo) | yes — host plugin, build engine, AI agent, browser client, 4 test suites |
| Repository is at least 1 day old | applies after the repository is first published; submit no earlier than the next day |
| Actively maintained | versioned in `CHANGELOG.md`, tests and validation run before every release |
| `dsh-plugin` topic on the repository | to add on GitHub after publishing |
| Description is accurate and matches the code | the English line above describes builds, launching and AI editing — all three exist |
| Category matches what the plugin does | `dev` |
| No meta-package (a bundle that only lists dependencies) | not applicable — the package ships its own behaviour |
| Dependencies point at the original authors | no dependencies at all |

## Repository-side extras (already prepared)

- `screenshots.json` at the package root, listing `docs/screenshots/builds.png`
  and `docs/screenshots/ai-editor.png`.
  Relative paths are resolved against that file and must stay inside the
  repository. Storefronts show 1–8 images and fall back to images extracted from
  the README when the file is absent; declaring them only controls the order.
- `license: MIT`, `repository`, `homepage` and `bugs` in `package.json` — the
  catalog and npm linking read them.
- `engines.dsh: ">=0.2.1-rc.1"` with **no upper bound**, so the entry does not
  claim compatibility with one release. No `peerDependencies` on
  `@deepseek-ai/*` are declared, because the plugin imports none of them — the
  host uses only `ctx` services and Node built-ins, and the browser bundle uses
  the loader-provided `react`. This removes the usual `ERESOLVE` failure mode
  from prerelease peer ranges.

## What the CI checks

1. At most 3 entries per pull request.
2. `dsh.bundle` present in `package.json` (root, or `packages/`/`plugins/`/`apps/`).
3. Repository age ≥ 1 day.
4. `awesome-lint` and the site build: filename, URL shape, category value, a
   non-empty single-line `description.en`, icon/tarball hosted on GitHub.

Anything a maintainer reads — accuracy of the description, the fit of the
category, whether the plugin duplicates an existing entry — cannot be fixed by
CI. The list states plainly that it is not a quality ranking and not a security
review.

## Optional, and not done yet

- Publish the package to npm so storefronts can show download counts. `npm
  publish` from the repository root works as-is (`files` already restricts the
  package to the plugin, docs and assets). The published package's `repository`
  field must point back at this repository.
- Attach a prebuilt `.tgz` to a GitHub Release and add a pinned `tarball:` URL.
  Only useful for packages that cannot be installed from source.

## Local checks before submitting

```powershell
node scripts\validate.mjs          # manifest, locales, docs, syntax, no local paths
node test\tools.test.mjs            # file tools and path guards
node test\host.test.mjs             # routes, settings, tool schemas
node test\client.test.mjs           # client bundle, slots, dictionaries
node test\snapshot.test.mjs         # snapshots and restore
```

`validate.mjs` fails if any scanned file contains an absolute local path, so the
repository can be copied to any machine as-is.
