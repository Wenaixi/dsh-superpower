# dsh-superpower

[English](./README.md) | [中文](./README.zh.md)

[![npm](https://img.shields.io/npm/v/@wenaixi%2Fdsh-superpower?label=npm)](https://www.npmjs.com/package/@wenaixi/dsh-superpower)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![DSH](https://img.shields.io/badge/DSH-0.4.x-7c3aed)](https://github.com/deepseek-ai/deepseek-harness)
[![Node](https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-5FA04E)](https://nodejs.org)
[![pnpm](https://img.shields.io/badge/pnpm-%3E%3D11-F69220)](https://pnpm.io)

<img src="./icon.png" alt="@wenaixi/dsh-superpower" width="128" height="128">

A DSH port of [obra/superpowers](https://github.com/obra/superpowers). 15 skills are injected into `ctx.skills`. Skill bodies are the upstream English originals adapted for DSH; the panel switches the description each skill shows in the model catalog and the slash-command (`/`) skill menu between Chinese and English, while skill names stay as upstream English.

## Install

Requires the dsh runtime in the range `>=0.4.0-alpha.1 <=0.4.99` (`0.4.99` is a deliberate upper-bound sentinel that keeps support inside the 0.4 line) (`npm i -g @deepseek-ai/dsh`); Node and pnpm floors are in the badges above.

On Windows, the `subagent-driven-development` and `executing-plans` skills need a POSIX shell: their helper scripts (`sdd-workspace`, `task-brief`, `review-package`, `task-start`, `task-done`) are bash scripts. Install Git Bash (or another POSIX shell) and make sure `bash` is on `PATH`; a DSH session on Windows otherwise only provides pwsh, and the first script call fails.

The commands below use `<profile>` as a placeholder — replace it with the name of the profile you actually run (`web`, `tui`, `headless`, or any custom one under `$DSH_HOME/profiles`). Every `dsh` subcommand takes it via `--profile`.

```bash
# A - npm (recommended, always latest)
dsh plugin --profile <profile> add @wenaixi/dsh-superpower

# A2 - the unscoped name, same version, same code
dsh plugin --profile <profile> add dsh-superpower

# B - GitHub (bypasses mirror lag)
dsh plugin --profile <profile> add github:Wenaixi/dsh-superpower

# Verify the bundle landed in the composed config (works for either package name)
dsh --profile <profile> --dump-config | grep -A2 superpowers
# # == @wenaixi/dsh-superpower (or dsh-superpower) / - id: superpowers

dsh --profile <profile>  # skills are available immediately
```

To install a **specific** version instead of the latest, append `@<version>` or `#v<version>`:

```bash
dsh plugin --profile <profile> add @wenaixi/dsh-superpower@<version>
```

Check what versions exist with `npm view @wenaixi/dsh-superpower versions`.

> **Note on package name**: both `@wenaixi/dsh-superpower` and the unscoped `dsh-superpower` are published from the same source at the same version, so either name works. Install one of them, not both: they carry the same `cordis.patch.yml` entry id (`superpowers`), and a profile that mounts both would have the second layer shadow the first.


Local development or offline install:

```bash
git clone https://github.com/Wenaixi/dsh-superpower && cd dsh-superpower
pnpm install && pnpm verify && pnpm typecheck   # full offline gates
dsh plugin --profile <profile> add ./                   # install from local path
pnpm pack && dsh plugin --profile <profile> add ./wenaixi-dsh-superpower-*.tgz

# Update / remove (use whichever package name you installed)
dsh plugin --profile <profile> add <package>
dsh plugin --profile <profile> remove <package>
```

## What it is

A prescriptive engineering methodology: design first, slice the plan into verifiable steps, drive with tests, find the root cause before fixing, and run verification commands before claiming completion. It ships as a `dsh.bundle`, writes nothing beyond the profile's `cordis.patch.yml` configuration (switch and language state), uninstalls cleanly, and rebuilds itself through HMR.

Skill bodies are the upstream English originals (DSH-adapted: symbols, platform references, DSH-only sections). Each `SKILL.md` declares both an English `description` and a Chinese `description_zh`; the panel's language switch picks which one the model sees, without changing the body.

## Skills

| Skill | When to use |
|---|---|
| `using-superpowers` | Start of every conversation: check for applicable skills before anything else |
| `brainstorming` | Before creative work: clarify intent, requirements, and design |
| `writing-plans` | Once the design is settled, slice it into verifiable tasks |
| `using-git-worktrees` | When work needs an isolated workspace |
| `executing-plans` | Execute the plan yourself in this session |
| `subagent-driven-development` | A plan with independent tasks, dispatched to subagents |
| `dispatching-parallel-agents` | Two or more independent tasks, dispatched in parallel |
| `test-driven-development` | Write the test before the implementation |
| `systematic-debugging` | A bug appeared: find the root cause before proposing fixes |
| `verification-before-completion` | Run verification commands before claiming completion |
| `requesting-code-review` | Request review after finishing work, before a PR |
| `receiving-code-review` | Verify review feedback technically before implementing it |
| `diagnosing-superpowers` | A session went wrong or cost too much: find out why |
| `finishing-a-development-branch` | Decide whether to merge, open a PR, or keep the branch |
| `writing-skills` | Create or edit a skill |

Tool mapping (Bash to pwsh, Read/Write to fs, and so on) lives in `skills/using-superpowers/references/dsh-tools.md`.

### Same-name precedence

The official registry arbitrates same-name collisions in two steps. Within one layer, ascending `rank` decides; this bundle registers at rank 10, below `dsh-skill-filesystem` project and user roots (100-500) and official bundled skills (600). Across layers, the nearest layer wins outright and rank is not consulted: in a default web/desktop session the preset layer (project and user skills, preset-bundled skills) is nearer than this profile bundle's global layer, so it shadows this bundle's same-name skills. Rank only settles collisions inside one layer.

## Skill switches and language

Open the **Superpowers Skill Suite** card (`@wenaixi/dsh-superpower`; the unscoped `dsh-superpower` package shows the same title) in the plugin manager; the panel sits at the bottom of its detail page.

- One switch per skill. Off means both sides lose it: the model no longer sees it in the available-skill catalog and `skill` tool calls are rejected; you can no longer reach it from slash-command completion or the CLI skill list.
- A 3-state segmented control (`中文 / English / Follow host (auto)`; the auto label is localized, e.g. `跟随宿主（自动）` under a Chinese Host UI) at the top of the panel switches the description language of all 15 skills at once. It changes only the `Superpower Skill:` text: the rest of the panel follows the Host UI language and skill bodies stay English. Both descriptions carry the `Superpower Skill:` / `Superpower Skill：` prefix. When unset, descriptions follow the Host UI language (English when the Host sets no language) and the control displays an indicator; picking `中文` or `English` locks the selection, and picking the auto option clears the explicit choice. The choice is stored as a `language` preference in the profile (unset when no explicit choice is stored).
- The panel header carries enable-all, disable-all, restore-defaults, and a search box.
- Changes take effect immediately; the running turn is unaffected and the next turn sees the new catalog and language.
- State lives in the profile's `cordis.patch.yml` (`disabled` map and `language` preference) and travels with the profile.
- Only this bundle's 15 skills are affected; official and third-party skills are untouched.


## Usage

```
"Build me X"          -> brainstorming -> writing-plans -> subagent-driven-development
"Fix this bug"        -> systematic-debugging
"Review this"         -> requesting-code-review
"That session went wrong" -> diagnosing-superpowers
```

Check: `await ctx.skills.list({cwd})` should return 15 entries with `provider: superpowers`.

## Development

```bash
# Full offline gates: build, every scripts/*.test.mjs, verify.mjs, switch probe,
# same-name stub, and the existing-session catalog update probe.
pnpm verify
pnpm typecheck                 # tsc --noEmit (not included in pnpm verify)
pnpm run test:unit             # quick loop against existing lib/ without rebuilding

# Optional: same-name precedence against the official @deepseek-ai/dsh-skill-filesystem.
#   That package is not a direct profile dependency; the script probes the profile
#   entry, the real .pnpm store directory, and the global dsh installation.
#   On a machine without dsh (plain CI), the self-built stub inside pnpm verify covers it.
node scripts/check-same-name-priority-fs.mjs

# Optional: full upstream sync review (deep + tokens both green; needs SP_UPSTREAM)
SP_UPSTREAM=../superpowers/skills node scripts/review-sync.mjs

dsh --profile <profile> --dump-config  # assert "- id: superpowers"
```

Tests that import `lib/` run against the built artifacts, so after editing `src/` use `pnpm verify` (which builds first) rather than `pnpm run test:unit`.

### Browser verification

Optional. Needs dsh plus the Python packages pinned in `scripts/browser/requirements.txt` (Playwright + PyYAML):

```bash
python -m pip install -r scripts/browser/requirements.txt
python -m playwright install chromium
```

This remains a local manual check: it is not part of `pnpm verify` or CI. Run it against an isolated instance (a throwaway `DSH_HOME` plus a dedicated profile that only has dsh-base, dsh-web-app, and this plugin), never your real web profile, and pass `DSH_VERIFY_ISOLATED=1` explicitly. The scripts refuse port 3080, non-loopback URLs and real `~/.dsh` paths before launching a browser. Addresses and paths are passed on the command line; the browser executable defaults to Playwright's bundled Chromium and can be overridden with `--chrome <path>` or the `CHROME_PATH` environment variable. The access token is read only from `DSH_WEB_TOKEN` in the environment, never from argv. Output prints only a redacted superpowers summary, never the full patch or tokens:

| Script | What it verifies |
|---|---|
| `scripts/browser/verify-switch-ui.py` | Real Web UI: open the plugin card, flip switches, click bulk buttons, search-filter, then read `cordis.patch.yml` back |
| `scripts/browser/verify-model-perception.py` | Four-phase disabled-only YAML replay helper: reads `cordis.patch.yml`, replays it in a child Node process against the real `SkillRegistry`, and compares UI rows with the Host catalog |

```bash
# 1. Start a Web server on an isolated profile with this plugin (throwaway DSH_HOME, see docs/compatibility.md); note the token in the startup log
dsh --profile <profile> --no-open --port 3199

# 2. The profile you started above lives under the throwaway DSH_HOME
PROFILE_DIR="$DSH_HOME/profiles/<profile>"

# 3. Full panel pass (the token travels only in the environment)
DSH_VERIFY_ISOLATED=1 DSH_WEB_TOKEN=<token> python scripts/browser/verify-switch-ui.py \
  http://127.0.0.1:3199 .verify-shots "$PROFILE_DIR/cordis.patch.yml" .verify-shots/expected.json

# 4. UI and Host four-phase loop
DSH_VERIFY_ISOLATED=1 DSH_WEB_TOKEN=<token> python scripts/browser/verify-model-perception.py \
  http://127.0.0.1:3199 "$PROFILE_DIR" "$PROFILE_DIR/cordis.patch.yml" .verify-shots
```

Model-probe scope: only profiles without inherited (base) layers and only the `disabled` switch flow. The model side does not go through the running instance's settings, ConfigForm, Loader, or hot reload, and does not cover language switching or the Repair button. It is an auxiliary manual tool, not a release gate; set `VERIFY_EXPECTED_PLUGIN_ROOT=<repo>` so a package installed from an old build is rejected. Inherited-layer, language and repair behavior still needs separate isolated Web verification.

`expected.json` is the array of 15 skill names, used to assert that UI row order matches the `skills/` directory (write it where the command above reads it from):

```bash
mkdir -p .verify-shots
node -e "import('./lib/superpowers.js').then(async m=>{const c=await m.SkillCatalog.fromDirectory('skills');require('fs').writeFileSync('.verify-shots/expected.json',JSON.stringify(c.verifyIntegrity().entries.map(e=>e.document.name)))})"
```

Screenshots and `expected.json` land in `.verify-shots/`, which is git-ignored.

### Known limitations

- Auto language mode reads the Host's stored `locale` preference. When no preference is stored, descriptions default to English even if the browser or system UI falls back to Chinese; the plugin does not receive the browser's active language yet.
- The automated gates are offline: they do not launch a real browser or a real DSH Web instance. Real DOM/React rendering and real `app-boot/config-reload` / settings dispatch still require isolated manual verification; the model probe only replays the `disabled` YAML subset and does not cover inherited layers, language switching, or the Repair button.

## Layout

```
src/superpowers.ts  # plugin entry, SkillProvider rank 10
src/catalog.ts      # SkillCatalog: catalog, three-key fingerprint probe, snapshot reuse, spec self-test
src/document.ts     # SkillDocument: frontmatter parsing, contract mapping, built-in selfTest
src/switches.ts     # skill switches and language preference, built-in selfTest
src/client.js       # browser half: switch and language panel on the plugin card, hand-written CJS factory
skills/             # 15 skills, English bodies, bilingual frontmatter descriptions
lib/                # committed build artifacts so GitHub installs need no build
locale/             # plugin card title and description (zh/en); panel UI follows the Host locale
icon.png            # plugin card, README header, GitHub avatar
scripts/            # gates, precedence runs, switch runs, upstream sync review, browser verification
scripts/build-client.mjs      # copies the client artifact, then checks the inline catalog against skills/
scripts/lib/contract.mjs         # skill content contract checks, all rules in one place
scripts/lib/sync-engine.mjs      # upstream sync engine, returns structured diagnostics
scripts/lib/harness-common.mjs   # shared skeleton for the two same-name arbitration runs
scripts/lib/client-manifest.mjs  # inline catalog vs skills/ drift check
scripts/lib/sync-common.mjs      # shared sync primitives: normalization, code fences, walk
```

## Changelog

Release notes live in [CHANGELOG.md](./CHANGELOG.md), newest first, one section per version.

## FAQ

**404 after install, or wrong version?** Install from GitHub instead, or add `--registry https://registry.npmjs.org`. No allowlist is needed. Check the latest version with `npm view @wenaixi/dsh-superpower --registry https://registry.npmjs.org`.

**Empty card title, description, or icon?** Usually `package.json`'s `exports` does not expose `./package.json` and `./locale/*.json`, or `icon` points at an absolute path outside the package. `node scripts/verify.mjs` asserts both, plus whether `files` ships the icon.

## License

MIT. Full text in [LICENSE](./LICENSE).

## Contributing

Issues and PRs welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md).

## Credits

- Upstream [obra/superpowers](https://github.com/obra/superpowers)
- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) for the three-role plugin architecture
- [dsh-plugin-dev](https://github.com/Wenaixi/dsh-plugin-dev) for DSH plugin development standards, architecture references, and verification methodologies
