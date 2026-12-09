# Distribution: implementation plan

Hand-off for an implementing agent (Claude Code). The design and its reasons are in
[DISTRIBUTION.md](DISTRIBUTION.md): read it first, this file only says how to build it. Follow [AGENTS.md](../AGENTS.md):
one worktree per work package, `npm run verify` before landing, land only with `node scripts/worktree.mjs land <slug>`,
and say what you did not verify.

## Starting point

- **The Electron shell must be on `main` first.** At the time of writing it is complete but not landed: commits
  `5da011e..507a5b1` on branch `howl/electron-shell` (local repo; the remote was not checked). Land it (or rebase onto
  it) before starting. Everything below assumes `apps/desktop/electron/{main,engine,runtime,ipc,tray,keys,preload}.ts`,
  `scripts/package-app.mjs` (NSIS installer via electron-builder), `scripts/lib/electron-build.mjs`,
  `scripts/build-electron.mjs` and `apps/desktop/electron-builder.yml` exist.
- Facts read from that branch (read, not run) that shape the plan:
  1. `scripts/package-app.mjs` is already the **installer** build. The npm payload build is a new script:
     `scripts/package-npm.mjs`. Do not reuse the name.
  2. The shell has two layouts: *dev* (`!app.isPackaged`: pinned Node + tsx on the TypeScript sources, devtools on) and
     *installer* (`app.isPackaged`: engine in `process.resourcesPath/engine`). Launching `electron <appDir>` from the
     launcher is `isPackaged === false`, so without work it would take the **dev** path and look for tsx and sources.
     A third layout, *npm*, is needed (WP1).
  3. `electron` is a pinned devDependency (45.7.0). The npm payload must not depend on it; the launcher installs it
     separately and the payload records the version it needs.
  4. The engine is bundled by `scripts/package-engine.mjs` into `apps/desktop/build/engine/main.mjs` with these external
     dependencies: `@earendil-works/*`, `ws`, `mammoth`, `xlsx`, `jszip`, `pdfjs-dist`, `playwright-core`, `yaml`, `esbuild`.
     Workspace packages (`@howlness/protocol`) are bundled in and must never be listed as dependencies.
  5. No dependency has an install script, so `--ignore-scripts` is safe for the payload. Electron itself has one
     (its binary download), which the launcher runs explicitly.
  6. The page is served by the shell from `dist/` over the `app://` protocol, and `.github/workflows/release.yml`
     already exists and expects `scripts/package-npm.mjs` with flags `--version`, `--out`, `--smoke`.

## Work packages

Order: WP1 → WP2 → WP3 → WP4 → WP5 → WP6. WP3 only needs WP2's output format, so it can be
started in parallel with WP1 once the payload layout (below) is agreed.

### WP1. "npm layout" in the Electron shell

Files: `apps/desktop/electron/runtime.ts`, `main.ts`, `engine.ts`, `logic.ts` and their tests.
- Detect the layout once: `installer` if `app.isPackaged`; `npm` if `<appRoot>/engine/main.mjs` exists next to
  `dist-electron/` and the app is not packaged; otherwise `dev`. `HOWLNESS_LAYOUT` may force one (tests only).
- `npm` layout: engine = `process.execPath` with `ELECTRON_RUN_AS_NODE=1` running `<appRoot>/engine/main.mjs`; page from
  `<appRoot>/dist`; icons from `<appRoot>/build`; devtools off (unless `HOWLNESS_DEVTOOLS=1`); the harness
  self-apply capability off (there is no checkout), exactly as the installer layout; same userData path and
  single-instance lock.
- Put the layout decision in pure functions in `logic.ts` and unit-test it (all three layouts, the forced override).
- Add the `--check-boot` flag: start the engine with a temporary `HOWLNESS_DATA_DIR`, wait for `HOWLNESS_READY`, then
  exit 0 (non-zero and a message on stderr if it does not become ready in 45 s). No window, no tray, no single-instance lock.
- Acceptance: unit tests pass; `electron apps/desktop --check-boot` style invocation works against a hand-assembled
  npm layout folder (WP2 automates that).

### WP2. `scripts/package-npm.mjs` (the payload)

Output folder (default `dist/npm`, `--out` to change):
```
package.json          name howlness-app, version from --version, "main": "dist-electron/main.cjs",
                      "howlness": { "electron": "<pinned version from apps/desktop/package.json>", "minLauncher": "0.1.0" },
                      "dependencies": engine production dependencies minus @howlness/*, "files" allowlist
npm-shrinkwrap.json   generated: install the dependencies in a temp dir with --package-lock-only, then npm shrinkwrap
dist/                 built page (vite build)
dist-electron/        built shell (scripts/build-electron.mjs)
engine/main.mjs       bundled engine (package-engine.mjs logic, without its own npm install)
build/icon.ico, build/icon.png
```
- No `node_modules`, no sources, no tests, no source maps, nothing from `.worktrees`, `.e2e-runs`, `docs`.
- Reuse the existing build steps by extracting shared code into `scripts/lib/` rather than copying
  `package-engine.mjs`; keep `package-engine.mjs` behaviour unchanged for the installer.
- `--smoke <dir>`: copy the folder to a temp dir, `npm install --omit=dev --ignore-scripts` there, walk the installed tree
  and **fail on any `hasInstallScript` package**, then run the bundled engine on Electron's Node (or the pinned test Node
  when Electron is not installed) with a temp data dir and wait for `HOWLNESS_READY`. Print the installed size.
- Tests: a vitest/`node:test` unit test that builds into a temp dir and asserts the file list, the dependency list
  (no `@howlness/*`, no `electron`), and that no source or test path leaked.
- Add `"package:npm": "node scripts/package-npm.mjs"` to the root `package.json`.
- Acceptance: `node scripts/package-npm.mjs --version 0.1.1 --out dist/npm && node scripts/package-npm.mjs --smoke dist/npm`
  succeeds on Windows; the published size is reported and sane (record it in DISTRIBUTION.md).

### WP3. The launcher (`packages/launcher`, published as `howlness`)

Zero runtime dependencies, ESM, Node ≥ 18, `bin: { howlness: "bin/howlness.mjs" }`, `files` allowlist, no install scripts.
Never start processes through a shell string; use `spawn(file, args)`. Every path is under `HOWLNESS_HOME`
(default `%LOCALAPPDATA%\howlness`, overridable for tests). Modules:
- `paths.mjs`, `state.mjs` (atomic write of `state.json`: `active`, `previous`, `pending`, `lastCheck`, `channel`, `nodePath`,
  `failures`, `heldBack`), `log.mjs` (`logs/launcher.log`, size-capped).
- `registry.mjs`: GET `<registry>/howlness-app/<channel>` with `fetch`, 3 s timeout, never throws (offline is normal).
  Registry URL from `HOWLNESS_REGISTRY` or npm config, default `https://registry.npmjs.org`.
- `npm.mjs`: run npm as `node <npm-cli.js>` found next to `process.execPath` (fall back to `npm` on PATH); pass
  `--ignore-scripts --omit=dev --no-audit --no-fund --prefix <dir>` and the registry.
- `install.mjs`: install `howlness-app@<v>` into `app/<v>/` (via a temp folder, then rename, so a half install is never
  mistaken for a version); install `electron@<v>` into `runtime/electron-<v>/` only if missing, then run
  `node node_modules/electron/install.js` there. Verify `electron.exe` exists afterwards.
- `boot-check.mjs`: run `electron.exe app/<v> --check-boot` (WP1); pass/fail with the captured stderr.
- `update.mjs`: check → install → boot-check → set `pending`. Rate-limited by `lastCheck` (6 h) unless `--force`.
- `start.mjs`: apply `pending` (switch `active`/`previous`) then spawn `electron.exe app/<active>` detached with
  `windowsHide`, passing `HOWLNESS_HOME`, `HOWLNESS_LAUNCHER` (this launcher's `bin` path) and `HOWLNESS_NODE_PATH`.
  Start a background `update` first (detached, does not delay the window). Count a boot as failed if the app exits
  within 20 s with a non-zero code; after 2 failures set `active = previous` and `heldBack = <version>`.
- `shortcut.mjs`: Start-menu `.lnk` (user scope) targeting `<node.exe> <launcher>/bin/howlness.mjs`, window style minimized,
  icon from the runtime. Use a plain `WScript.Shell.CreateShortcut` invocation with fixed arguments, or write the `.lnk` from
  Node. Do not use `Add-Type`, encoded/hidden PowerShell, `wscript`/VBS, `PATH`, the registry or scheduled tasks.
- `cli.mjs` commands: *(default)* install if needed then start; `update`; `rollback`; `status`; `uninstall` (removes the
  shortcut, `app/`, `runtime/`, `launcher/`; keeps user data unless `--purge`).
- First run from `npx`: copy the launcher to `<home>/launcher/` and record `process.execPath`; later runs use that copy.
  If an installed payload's `howlness.minLauncher` is newer than the launcher, print `npx howlness@latest` and stop.
- Tests (`node:test`, run by `npm run test:unit`): a local HTTP server acts as the registry (metadata + tarballs built
  with `npm pack` from tiny fixture packages), `HOWLNESS_HOME` in a temp dir, a fake `electron` package whose
  `install.js` and `electron.exe` are stubs. Cover: fresh install, no-op update, update to a newer version, offline,
  boot-check failure keeps the old version, 2 failed starts roll back, held-back version is not retried, uninstall.
- Acceptance: all tests pass; one manual run on Windows against a real registry (scratch package names).

### WP4. Update UX in the shell

Files: `apps/desktop/electron/{main,ipc,preload}.ts`, `packages/protocol` (bridge type), a small Svelte banner.
- Main reads `<HOWLNESS_HOME>/state.json` (watch it) and exposes `howlness.updateStatus()` + an `update-ready` event
  through the bridge. In the `dev` and `installer` layouts the bridge reports "not managed".
- Banner (new, next to `HarnessBanner.svelte`, same look): "Update ready (x.y.z)", **Restart & apply**, **Later**.
  *Restart & apply* names the sessions it would interrupt, reusing the harness banner's busy-session logic, then asks main
  to spawn `<node> <launcher> start` detached and quit. Never restart while a session is working unless the user forces it.
- While the app runs, main spawns `<node> <launcher> update --background` every 6 h (the app is long-lived).
- Tests: unit tests for the status mapping and the banner's pending-session text; extend the Electron e2e with a fake
  `state.json` showing a pending update.

### WP5. CI and first publish

- Check `.github/workflows/release.yml` against the real script flags; keep the `ready` guard until `package-npm.mjs` is on
  `main`, then delete the guard.
- Add the launcher's tests to `npm run test:unit`.
- First publish by hand under scratch names (e.g. `howlness-app-scratch`, `howlness-scratch`) to prove the
  whole chain on a clean Windows profile. Then publish the real names. Check name availability first (`npm view`).
- Repository secret `NPM_TOKEN` (granular, publish rights on `howlness-app` only) and the `npm-publish` environment, as in
  DISTRIBUTION.md. The launcher is published by hand.

### WP6. Docs

Update `README.md` (requirements: Node only for the launcher; install with `npx howlness`; update/rollback/uninstall),
`AGENTS.md` (the release flow: every green merge to `main` publishes), and `docs/DISTRIBUTION.md` (package sizes).
The "Packaging" section of the README keeps the NSIS installer build, labelled as optional and unsigned.

## End-to-end acceptance (manual, clean Windows user, no admin)

1. `npx howlness` opens the window; a Start-menu shortcut exists; nothing was written outside the user profile.
2. Publish a new `howlness-app` version. Within one start (or 6 h while running) the banner offers it; applying it keeps
   sessions intact and the data folder untouched.
3. Publish a version whose engine cannot boot: users stay on the previous version, `howlness status` says why.
4. `howlness uninstall` leaves no shortcut and no folders (except user data unless `--purge`).
5. With the network off, the app still starts on the installed version.

## Do not

- Ship or generate any executable of our own, or use an install script, `irm | iex`, encoded or hidden PowerShell,
  `Add-Type`, hidden `wscript`/VBS, registry or scheduled-task changes.
- Install into OneDrive-synced folders (`%LOCALAPPDATA%` only) or the Desktop.
- Add the first-run setup guide here. It is the next design and builds on the launcher.
- Re-implement the harness's self-apply for installed builds. It stays off there; updates go through the launcher.

## Open questions for the owner

- npm names (`howlness`, `howlness-app`) unchecked; fall back to a scope if taken.
- Does the company network allow Electron's download (GitHub releases)? Is there an internal mirror to point
  `ELECTRON_MIRROR` at?
- The shortcut runs `node.exe`, so a console window may flash. Minimized plus the immediate detached start should keep it
  short; if it is still visible, consider pointing the shortcut at a copy of `electron.exe` in the launcher folder
  with the app path in `state.json`.
