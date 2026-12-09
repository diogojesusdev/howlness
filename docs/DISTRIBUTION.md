# Distributing howlness: npm launcher with self-update

**Status:** design, not implemented · **Depends on:** [ELECTRON-MIGRATION.md](ELECTRON-MIGRATION.md) · **Work breakdown:** [DISTRIBUTION-PLAN.md](DISTRIBUTION-PLAN.md)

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
| `howlness-app` | The **payload**: bundled engine (`main.mjs`), built SPA, Electron `main`/`preload`, production deps. Declares the Electron version it needs in `howlness.electron` in its `package.json`. | Every release |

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
   check in a throwaway data dir (the harness already has this "Check" step), then mark it `pending`.
3. Start the `active` version. A pending version is applied at the next start, or earlier from the existing
   harness banner ("Restart & apply"), which already names the sessions it would interrupt. Never restart
   under a running session.
4. If a freshly activated version fails to boot 2 times in a row, switch `active` back to `previous`, log why, and
   hold that version back until a newer one appears.
5. Keep the last 2 versions, delete older ones.

**Single instance:** the Electron main process takes the single-instance lock; launching again focuses the window.

## Avoid (these patterns trigger heuristics)

- Anything that downloads and executes in one step (`irm | iex`, `curl | sh`), encoded or hidden PowerShell,
  `Add-Type` compiling C# at run time, hidden `wscript`/`.vbs` launchers. The current `create-shortcut.ps1` /
  `launch.vbs` use some of these; they are fine for dev checkouts but must not be carried into the launcher.
  Create the `.lnk` with a plain `WScript.Shell.CreateShortcut` call, or from Node, and nothing else.
- `postinstall` scripts in `howlness-app` or any dependency (CI check: fail the build if one appears).
- Writing anywhere outside the user profile, touching `PATH`, the registry or scheduled tasks.

## Publishing

`.github/workflows/release.yml` does it, on the private repo:

- Every push to `main` (which is what `scripts/worktree.mjs land` does) and every pull request runs `npm run verify`
  on `windows-latest`. Docs-only changes are skipped.
- Only a push to `main` whose `verify` job is green reaches `publish`. The Playwright e2e suite runs alongside as
  an informational job and does not gate the release (one e2e test is currently flaky).
- `publish` builds `howlness-app` with `scripts/package-npm.mjs` (milestone 1; until it exists the job notices and skips; `package-app.mjs` is the separate NSIS installer build), smoke-tests it (install, no install scripts, engine boots), runs `npm publish`, then pushes a `vX.Y.Z` tag.
- Version = `major.minor` from the root `package.json` + the workflow run number as patch, so every green merge is a
  new, increasing version and no commit is needed to bump it. Bump `minor` by hand for a larger release.
  Renaming the workflow file resets the run number: bump `minor` if you do.
- Setup once: create a **granular npm token** (publish rights on `howlness-app` only) as the repository secret
  `NPM_TOKEN`, and create the `npm-publish` environment (optionally with required reviewers for a manual gate).
  npm trusted publishing (OIDC) can replace the token later; npm provenance needs a public repository.
- The launcher (`howlness`) changes rarely and is published by hand for now.
- Ship `npm-shrinkwrap.json` in `howlness-app` so users install exactly the dependency tree we tested.
- Channels: `latest` (default) and `next` (dist-tag; opt in through `state.json` or an env var).
- Updating is trust in the npm account: a stolen token ships code to every user. Keep the token in CI only.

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

- Package names on npm (`howlness`, `howlness-app`) are unverified.
- Does the company network allow Electron's binary download (GitHub releases)? Is there an internal mirror?
- Should an update ever apply while the app is idle without the user clicking (the banner has an auto-restart switch, off by default)?
