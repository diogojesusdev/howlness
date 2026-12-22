# Distributing howlness: npm launcher with self-update

**Status:** implemented (payload, launcher, update banner, CI); not yet published to npm · **Depends on:** [ELECTRON-MIGRATION.md](ELECTRON-MIGRATION.md) · **Work breakdown:** [DISTRIBUTION-PLAN.md](DISTRIBUTION-PLAN.md)

## Goals

1. One command installs it: `npx howlness`. No admin rights, no installer, no custom `.exe` of our own.
2. Users are always on the latest version without doing anything, and a bad release can be rolled back.
3. Nothing in the install path looks like malware to Defender, SmartScreen, Smart App Control or an EDR.
4. First run guides the user through setup (separate doc, built on top of this launcher).

**Non-goals:** macOS/Linux, MSI/enterprise deployment, code signing (revisit if we ever buy a certificate).

## Why this shape

Unsigned executables have no SmartScreen reputation, and reputation is per file hash, so every release of an
unsigned `.exe` or installer starts from zero. Windows 11 Smart App Control goes further and blocks unsigned
executables without reputation. So we ship **no executable of our own**: everything we publish is JavaScript,
the only binaries are Node (`node.exe`, signed by the OpenJS Foundation, already on the user's machine) and the
prebuilt Electron runtime, fetched by npm tooling rather than a browser.
To verify (spike, see Milestone 0): that Electron's `electron.exe` is Authenticode-signed and runs from
`%LOCALAPPDATA%` on a company laptop with Defender/EDR on.

## Packages

| Package | What | Changes |
|---|---|---|
| `howlness` | The **launcher**: tiny, zero dependencies, `bin` entry. Installs, updates, starts, rolls back. | Rarely |
| `howlness-app` (and `howlness-app-copilot`, see Editions) | The **payload**: bundled engine (`main.mjs`), built SPA, Electron `main`/`preload`, production deps. Declares the Electron version it needs in `howlness.electron` in its `package.json`. | Every release |

(Names are unverified: check availability on npm, fall back to a scope such as `@<user>/howlness`.)
Only built output is published (`files` allowlist: no sources, tests, `.e2e-runs`, `.worktrees`, docs). The
repository stays private; the published tarball is public. Do not put anything in it that you would not publish.

## On-disk layout (per user, never in OneDrive)

```
%LOCALAPPDATA%\howlness\
  launcher\              copy of the launcher; the Start-menu shortcut points here (stable path)
  app\<version>\         one npm install of howlness-app@<version> (--omit=dev --ignore-scripts)
  runtime\electron-<v>\  Electron, shared by every app version that pins <v>
  state.json             { active, previous, lastCheck, channel, nodePath, failures }
  logs\launcher.log
%APPDATA%\com.howlness.app   user data (sessions etc.), untouched by updates
```

Electron is ~100+ MB and changes rarely, so it lives apart from the payload: an ordinary update downloads only
the small payload. `--ignore-scripts` also skips Electron's own postinstall, so the launcher runs Electron's
`install.js` itself, once per Electron version, into `runtime\`.

## Flows

**First run (`npx howlness`)**
1. Copy the launcher to `%LOCALAPPDATA%\howlness\launcher` and record `process.execPath` (the user's Node).
2. Install the latest `howlness-app` and the Electron runtime it pins.
3. Create a Start-menu shortcut (user scope, no admin) to `node.exe <launcher>\bin.js` with a minimized window.
4. Start the app. The first-run setup guide takes over from here.

**Every start**
1. Read `state.json`; if the last check is older than ~6 h, ask the registry for the latest version
   (`registry.npmjs.org/howlness-app/latest`, 3 s timeout, failure is silent: offline just runs what is installed).
2. If newer: install it into `app\<new>\` in the background (npm verifies the tarball integrity), run the engine boot
   check in a throwaway data dir, then mark it `pending`.
3. Start the `active` version. A pending version is applied at the next start, or earlier from an update banner
   ("Restart & apply") that names the sessions it would interrupt. Never restart
   under a running session.
4. If a freshly activated version fails to boot 2 times in a row, switch `active` back to `previous`, log why, and
   hold that version back until a newer one appears.
5. Keep the last 2 versions, delete older ones.

**Single instance:** the Electron main process takes the single-instance lock; launching again focuses the window.

## Avoid (these patterns trigger heuristics)

- Anything that downloads and executes in one step (`irm | iex`, `curl | sh`), encoded or hidden PowerShell,
  `Add-Type` compiling C# at run time, hidden `wscript`/`.vbs` launchers. The dev `create-shortcut.ps1` still uses
  `Add-Type` (it is fine for dev checkouts, and its old `launch.vbs` was flagged and removed); neither belongs in the launcher.
  Create the `.lnk` with a plain `WScript.Shell.CreateShortcut` call, or from Node, and nothing else.
- `postinstall` scripts in `howlness-app` or any dependency (CI check: fail the build if one appears).
- Writing anywhere outside the user profile, touching `PATH`, the registry or scheduled tasks.

## Publishing

`.github/workflows/release.yml` does it, on the private repo:

- Every push to `main` (which is what `scripts/worktree.mjs land` does) and every pull request runs `npm run verify`
  on `windows-latest`. Docs-only changes are skipped.
- Only a push to `main` whose `verify`, `smoke` and `package` jobs are green reaches `publish`. `smoke` is the small set
  of browser tests of the main flows (`e2e/smoke.spec.ts`, ADR-0039). The rest of the Playwright suite (`e2e.yml`) is
  run by hand and gates nothing. It is
  kept out of `release.yml` because that workflow runs one at a time: a release run would otherwise wait out the
  previous run's e2e job.
- `publish` builds `howlness-app` with `scripts/package-npm.mjs` (milestone 1; until it exists the job notices and skips; `package-app.mjs` is the separate NSIS installer build), smoke-tests it (install, no install scripts, engine boots), runs `npm publish`, then pushes a `vX.Y.Z` tag.
- Version = `major.minor` from the root `package.json` + the workflow run number as patch, so every green merge is a
  new, increasing version and no commit is needed to bump it. Bump `minor` by hand for a larger release.
  Renaming the workflow file resets the run number: bump `minor` if you do.
- Setup once, with **no stored token** (npm trusted publishing, OIDC). After the first manual publish of each package,
  on npmjs.com open `howlness-app` and `howlness-app-copilot` → Settings → Trusted Publisher → GitHub Actions, and enter
  owner `diogojesusdev`, repository `howlness`, workflow `release.yml`, environment `npm-publish`. In GitHub, create the
  `npm-publish` environment (optionally with required reviewers for a manual gate) and set the repository variable
  `NPM_PUBLISH` to `true` (Settings → Secrets and variables → Actions → Variables). The job needs `id-token: write` and
  npm 11.5.1+, which the workflow installs. A stolen CI run cannot leak a long-lived token because none exists.
- The launcher (`howlness`) changes rarely. The same `publish` job publishes it when the `version` in
  `packages/launcher/package.json` is not on npm yet (it needs its own trusted publisher on npm, same workflow and
  environment); bump that version by hand to release one.
- **AI release notes:** after `publish` pushes the `vX.Y.Z` tag, the `release-notes` job (`scripts/release-notes.mjs`) writes the GitHub release for it: notes generated by DeepSeek (`POST https://api.deepseek.com/chat/completions`, model `deepseek-flash`, override with the repository variable `RELEASE_NOTES_MODEL`) from the commit messages since the previous `vX.Y.Z` tag, grouped into What's new / Improved / Fixed with a **Full Changelog** compare link, published on their own with no approval gate. It needs the `DEEPSEEK_API_KEY` secret (the same key the app's DeepSeek backend uses); without it, or when the call fails or returns nothing usable, the job falls back to a grouped commit list, so a release is never blocked by its notes. The job is skipped when `publish` did not run (not a push to `main`, or `NPM_PUBLISH` off).
- **Release notes in the app:** the TopBar's version label has a `Release notes` link that opens a modal with the version's GitHub release notes rendered as Markdown; both npm payloads and source checkouts have it. The engine reads them from the public GitHub API (`GET /api/releases/notes?version=X.Y.Z`, cached), and a source checkout shows the latest published release's version from `GET /api/releases/latest` instead of the placeholder version in its own package.json (falling back to it when GitHub is unreachable). The notice is generated after `publish` pushes the tag; if a release's notes are not on GitHub yet the dialog says so.
- **Release notes by hand:** `node scripts/release-notes.mjs --tag vX.Y.Z --dry-run` prints the notes (no GitHub call); `--publish` creates or updates the release (`--force` rewrites an existing one); `--from vA --to vB` sets the range. `.github/workflows/release-notes-backfill.yml` (manual: Actions → Run workflow) runs `--backfill --publish` over the `vX.Y.Z` tags that have no release yet, oldest first (inputs `from`, `to`, `dry_run`, `force`); it is safe to run again.
- Ship `npm-shrinkwrap.json` in `howlness-app` so users install exactly the dependency tree we tested.
- Channels: `latest` (default) and `next` (dist-tag; opt in through `state.json` or an env var).
- Updating is trust in the npm account and in the `release.yml` workflow on `main`: whoever can change either ships code to every user. CI holds no npm token (trusted publishing).

## Editions: `--copilot-only`

`npx howlness --copilot-only` installs the **Copilot-only edition**: a separate payload package, `howlness-app-copilot`
(same version number, same build), whose dependencies leave out the PI packages (`@earendil-works/*`). It has no
OpenRouter or DeepSeek backend at all: the engine forces the Copilot CLI backend, hides the backend picker, both PI
keys and the hand-off to either of them, and never starts the PI runtime. `npx howlness --full` switches back (the
installed versions are replaced; Electron and the user's data are kept). The choice is `edition` in `state.json`, so
later starts, the shortcut and background updates stay on it.

- **How the engine knows:** the payload's `package.json` carries `howlness.edition: "copilot"`; the shell (npm layout)
  reads it and sets `HOWLNESS_EDITION` for the engine (`apps/engine/src/edition.ts`). `AppState.edition` tells the page.
- **Why a second package and not an install-time switch:** npm cannot skip one regular dependency by a flag, optional
  dependencies would install silently without them on any failure, and a separate package keeps its own
  `npm-shrinkwrap.json`. The PI SDK was already loaded lazily; `pi/mcp.ts` was the one static import and is lazy now.
- **Size:** 40 packages and 167 MB of dependencies, against 158 and 225 MB for the full edition: PDF, spreadsheet and
  Playwright code dominates what is left.
- **CI** builds, smoke-tests and publishes both packages with the same version. The smoke test for this edition fails if
  anything of PI is installed. `minLauncher` is 0.2.0 for it, the launcher that knows editions.
- A session started on the full edition cannot be reopened in this one (its backend is gone); the engine says how to switch.

## What was built, and where it differs from the sketch above

- **Payload:** `scripts/package-npm.mjs` (`--version`, `--out`, `--smoke [--engine-only]`), helpers and tests in
  `scripts/lib/npm-payload.*`. 8.3 MB before dependencies, about 310 MB of production dependencies once installed
  (PI and its tree; the Kubernetes MCP server is not shipped: its preset runs `npx -y kubernetes-mcp-server@0.2.0`,
  which fetches the package and this platform's ~88 MB build on the first start, so the payload stays small and the
  first Kubernetes session needs the network); Electron is separate.
- **Shell:** `detectLayout()` in `apps/desktop/electron/logic.ts` (installer / npm / dev) and `--check-boot`.
  `UpdateManager` (`electron/updates.ts`) reads the launcher's `state.json`, starts the 6-hourly background check and
  restarts through the launcher; the page shows `UpdateBanner.svelte`.
- **Launcher:** `packages/launcher`, no dependencies. The payload is installed as an npm *dependency*
  (`app/<v>/node_modules/howlness-app`), which is why its `npm-shrinkwrap.json` is honoured. The registry is asked with
  `npm view howlness-app@<channel> --json` rather than `fetch`, so the user's proxy, mirror and credentials apply
  (offline fails in about 5 s with no retries). The Start-menu shortcut is written with one fixed
  `WScript.Shell.CreateShortcut` PowerShell call (values passed through the environment); a hand-written `.lnk` was tried
  first and Windows would not resolve its target without a shell item list.
- **Install scripts:** the smoke test fails on any install script in the production tree except those listed in
  `REVIEWED_INSTALL_SCRIPTS` (`protobufjs`: its postinstall only prints a warning). The launcher never runs scripts.
- **Boot failures:** a start that exits non-zero within 20 s is retried once; the second failure rolls back to
  `previous` and sets `heldBack`. A failed boot check in the background does the same without ever activating it.
- **CI:** `release.yml` publishes only when the repository variable `NPM_PUBLISH` is `true`; otherwise the job builds and smoke-tests.

**Not verified yet:** a run on a clean Windows profile against the real registry (Electron's download through a
proxy, Defender/SmartScreen behaviour), `electron <app> --check-boot` on a machine where Chromium can start (the
sandbox this was built in could not start Electron, so the smoke test there used `--engine-only`), and the update banner
in the real window.

## Milestones

0. **Spike (before building):** on a real company laptop with Defender/EDR, run a hand-made payload through
   Electron from `%LOCALAPPDATA%`. Confirm `electron.exe` is not blocked, that Electron's download gets through the
   proxy, and that nothing warns. If Electron is blocked, fall back to the Edge/Chrome `--app=` window.
1. **Payload:** `scripts/package-npm.mjs` (builds on `package-engine.mjs`), after the Electron shell lands. Needs an "npm layout" in the shell, see the plan.
2. **Launcher:** install, start, shortcut, state file. Publish by hand to a scratch package name.
3. **Self-update:** check, background install, boot check, pending/apply, rollback.
4. **CI publish** and the `next` channel.
5. **First-run setup guide** (API key, Copilot CLI, `gh`, Chrome/Edge): separate design.

## Open questions

- Package names: `howlness` and `howlness-app` were both unregistered on npm on 2026-12-11. Publish soon to keep them.
- Does the company network allow Electron's binary download (GitHub releases)? Is there an internal mirror?
- Should an update ever apply while the app is idle without the user clicking (the banner has an auto-restart switch, off by default)?
