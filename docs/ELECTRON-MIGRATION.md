# Replace the Tauri shell with Electron

**Status:** planned · **Branch:** `howl/electron-shell` · **Owner:** one agent session, one worktree

## Why

The Rust in `apps/desktop/src-tauri` is a ~450-line shell: it finds Node, spawns the TypeScript engine, waits for
`HOWLNESS_READY`, runs the tray, stores the OpenRouter key and forwards three native plugins. It changed in 5 of 57
commits, yet it costs us:

- a 3.3 GB `target/` and a multi-minute cold Rust build per checkout and per worktree;
- a cargo check + link before every `npm run app` window;
- a Rust + MSVC toolchain for anyone touching the repo;
- the one hole in "change the harness from the harness": Rust edits cannot be applied from inside the app;
- installed builds that still need the user to install Node 22.19 (Tauri ships no JS runtime).

Electron replaces the shell with TypeScript and ships its own Node, so the installed app needs nothing else and every
part of the harness becomes self-applicable. We accept a larger installer and more RAM.

## Goals

1. `npm run app` opens the desktop window with no compile step beyond esbuild (sub-second).
2. Feature parity with today's shell (table below), same data directory, same engine protocol.
3. The packaged app runs on a machine with **no Node installed**.
4. Shell changes are applied from the harness banner like engine changes.
5. No Rust anywhere in the repo.

**Non-goals:** auto-update, macOS/Linux builds, code signing, changing the engine's architecture.

## Parity map

| Today (Tauri / Rust) | Electron replacement |
|---|---|
| `resolve_node()` (Node ≥ 22.19 search) | Dev only: same candidates as `scripts/dev.mjs` (`HOWLNESS_NODE`, `.tools/node/node.exe`, `node`). Packaged: Electron's own Node, no search |
| `engine_command` + `wait_for_ready` (45 s, `HOWLNESS_READY {...}` line, drain stdout/stderr) | `electron/engine.ts`, same env vars (`HOWLNESS_PORT=0`, `HOWLNESS_DATA_DIR`, `HOWLNESS_HOST`, `HOWLNESS_SUPERVISED=1`, `OPENROUTER_API_KEY`) |
| `kill_tree` (`taskkill /T /F`) | Same, from `child_process` |
| `engine_info` (polls up to 30 s) | `howlness.engineInfo()` over IPC, same wait |
| `node_status` | `howlness.nodeStatus()` (packaged: reports Electron's Node, always `found`) |
| `restart_engine` / tray *Restart harness* | `howlness.restartEngine()`, emits `engine-ready` / `engine-failed` |
| `set_counts` → tray tooltip | `howlness.setCounts(w, r)`, same label strings |
| `set_api_key` (Windows Credential Manager via `keyring`) | `howlness.setApiKey(key)` → `safeStorage`-encrypted file in userData |
| `has_api_key` | Dropped (the UI never calls it) |
| `tauri-plugin-dialog` `open({ directory })` | `howlness.pickFolder()` → `dialog.showOpenDialog` |
| `tauri-plugin-opener` `openUrl` | `howlness.openExternal(url)` → `shell.openExternal` (http/https/mailto only) |
| `tauri-plugin-notification` | `howlness.notify(title, body)` → main-process `Notification` |
| Tray: Show / Restart harness / Open data folder / Quit; left click shows, right click menu | `Tray` + `Menu`; *Open data folder* uses `shell.openPath` |
| Close hides to tray | `close` handler with a `quitting` flag |
| `tauri.conf.json` window 1320×840, min 1000×620 | `BrowserWindow` options |
| `zoomHotkeysEnabled` + `set-webview-zoom` (Ctrl +/-/0, Ctrl+wheel; added in e4c77ea) | View menu with `zoomIn`/`zoomOut`/`resetZoom` roles (kept, menu bar auto-hidden), plus a Ctrl+wheel handler that calls `howlness.zoom()` |
| CSP in `tauri.conf.json` | Header set by the `app://` protocol handler (packaged) |
| `dragDropEnabled: false` | Nothing: Electron delivers HTML5 drops. Keep the window-level guard in `src/main.ts` |
| WebView2 CDP via `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` | `HOWLNESS_CDP_PORT` → `app.commandLine.appendSwitch('remote-debugging-port', …)` |
| `dev-app.ps1` "already running" check on process name | `app.requestSingleInstanceLock()`; a second launch focuses the window |
| NSIS + MSI bundles, engine in `resources/engine` | electron-builder NSIS, engine as `extraResources` |

## Decisions

**D1. Electron version.** Use the newest stable major whose Node is ≥ 22.19 (Electron 40+ ships Node 24.x). Pin the
exact version in `apps/desktop/package.json`. Also bump the pinned `.tools/node` to the same Node line so tests run
on the Node that production runs on.

**D2. The engine stays a separate process.** Spawn it with `child_process.spawn`, **not** `utilityProcess`:
- Packaged: `spawn(process.execPath, [engineDir/main.mjs], { env: { ...env, ELECTRON_RUN_AS_NODE: '1' } })`.
- Dev: pinned Node + `node_modules/tsx/dist/cli.mjs apps/engine/src/main.ts`, exactly as the Rust debug branch does.

Why `spawn`: `harness.ts` probes new code by re-running `process.execPath` with the engine's argv
(`relaunchCommand`). That only works if the engine is a plain Node process whose env carries `ELECTRON_RUN_AS_NODE`.
No engine code changes are needed for this.

**D3. Data directory unchanged.** Before `app.whenReady()`, call
`app.setPath('userData', path.join(app.getPath('appData'), 'com.howlness.app'))`. Existing sessions, logs and
attachments keep working. `HOWLNESS_USER_DATA` overrides it, for tests only.

**D4. API key storage.** Store it in `userData/openrouter-key.bin`, encrypted with `safeStorage` (DPAPI on Windows).
There is no migration from Credential Manager: re-enter the key once in Settings (`OPENROUTER_API_KEY` still works).
Say so in the commit message and README.

**D5. Dev loop without electron-vite.** Add `scripts/dev-electron.mjs`, in the style of `scripts/dev.mjs`:
1. Start Vite as today (port from `HOWLNESS_UI_PORT`).
2. esbuild `--watch` builds `apps/desktop/electron/{main,preload}.ts` → `apps/desktop/dist-electron/{main,preload}.cjs`
   (CJS: a sandboxed preload must be CJS, and one format is simpler).
3. Launch `electron` with `HOWLNESS_DEV_URL=http://localhost:<uiPort>`.
4. Preload rebuilt → reload the window. Main rebuilt → **do not restart** by itself; the harness banner offers it
   (D8). `--auto-relaunch` restarts on every main rebuild, for hand-editing the shell.
5. Electron exits with code **75** → relaunch it (Vite keeps running). Any other code → stop everything.

`vite.config.ts` stays the browser/dev config. Drop `TAURI_` from `envPrefix` and the `src-tauri` watch ignore;
ignore `electron/**` and `dist-electron/**` instead.

**D6. Loading in production.** Register a privileged `app` scheme (`standard`, `secure`, `supportFetchAPI`) and serve
`apps/desktop/dist` from `app://howlness/`, with the CSP from `tauri.conf.json` set as a response header. In the
engine's allowed origins (`apps/engine/src/main.ts`), replace `tauri://localhost` and `http://tauri.localhost` with
`app://howlness`.

**D7. Renderer security.** `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`. The renderer talks to
the shell only through one bridge object, `window.howlness`, exposed with `contextBridge`. Its type,
`DesktopBridge`, lives in `packages/protocol` (it is a wire type between preload and UI). Block navigation away from
the app origin (`will-navigate`); `setWindowOpenHandler` sends http(s) links to `shell.openExternal` and denies the
rest.

**D8. Shell changes are self-applicable.** In `apps/engine/src/harness.ts` and `packages/protocol`:
- Replace the two `rust` entries in `WATCHED` with `{ rel: 'apps/desktop/electron', area: 'shell' }`.
- Rename `HarnessArea` `'rust'` → `'shell'` and `requiresRebuild` → `requiresRelaunch` ("the app window restarts").
- The baseline for `shell` must be taken when the **shell** started, not when the engine booted, or an engine-only
  restart would hide a pending shell change. Main passes `HOWLNESS_SHELL_STARTED_AT` (ms) to the engine, and the
  harness treats `shell` files changed after that time as pending. Read how `harness.ts` fingerprints first, and fit
  this into it rather than adding a second mechanism.
- `check()` for a shell change: esbuild-bundle `electron/main.ts` and `preload.ts` into the probe folder; a build
  error refuses the apply with the error, like a failed engine boot.
- `apply()` for a shell change: same pending-session rules and end-of-turn scheduling as an engine restart. The UI
  then calls `howlness.relaunchApp()`: main kills the engine and exits with 75, and `dev-electron.mjs` starts it again.
  In a packaged build the harness is unavailable already (no checkout), so there is nothing to do there.
- Update `HarnessBanner.svelte`, the messages in `harness.ts`, `apps/engine/test/harness.test.ts`, and the
  harness/agent prompt text in `builtin.ts` and `config.ts` (no more "`npm run tauri dev` rebuild").

**D9. Packaging.** Use electron-builder with config in `apps/desktop/electron-builder.yml`:
- `appId: com.howlness.app`, `productName: howlness`, target `nsis` (MSI dropped).
- `files`: `dist/**`, `dist-electron/**`. `extraResources`: `build/engine` → `engine`, outside asar.
- Icon: `build/icon.ico`.

`scripts/package-engine.mjs` writes to `apps/desktop/build/engine` (ignored) instead of `src-tauri/resources/engine`.
The root `npm run package` runs package-engine → `vite build` → esbuild main/preload → `electron-builder --win`.

**D10. Windows niceties.** Call `app.setAppUserModelId('com.howlness.app')` so notifications show the app name. The
tray icon is `build/icon.ico`.

## Layout

```
apps/desktop/
  electron/
    main.ts        app lifecycle, single-instance, userData path, window, app:// protocol, CDP switch
    engine.ts      EngineSupervisor: resolve node (dev), spawn, ready line, drain, kill tree, restart, events
    tray.ts        tray, menu, tooltip counts
    ipc.ts         ipcMain.handle for every bridge method
    keys.ts        safeStorage read/write/delete
    preload.ts     contextBridge.exposeInMainWorld('howlness', bridge)
    tsconfig.json  strict, types: node + electron
  build/           icon.ico, icon.png (moved from src-tauri/icons), engine/ (generated, ignored)
  dist-electron/   esbuild output (ignored)
  electron-builder.yml
```

Pure logic (ready-line parsing, version comparison, tray label, node candidates) goes in small functions with no
`electron` import, so vitest can test them without launching Electron.

## Phases

Work top to bottom. Each phase ends green on `npm run check` and its own acceptance checks. Commit per phase.

### Phase 0 — Worktree

_Done differently in the first run: the work was done in a scratch clone of `main` (so Windows git metadata stays untouched) and handed back as the branch `howl/electron-shell`; attach it with `git worktree add .worktrees/electron-shell howl/electron-shell` and run `npm install` there._

- `node scripts/worktree.mjs add electron-shell --install` (`--install` because dependencies change). Electron's
  postinstall downloads a binary from GitHub; if the network blocks it, set `ELECTRON_MIRROR` and say so.
- Commit this file as the branch's first commit.

### Phase 1 — Window and dev loop

- `electron`, `electron-builder` and `esbuild` become devDependencies of `@howlness/desktop`.
- `main.ts` (window, dev URL vs `app://`, single-instance), `preload.ts` (empty bridge), `scripts/dev-electron.mjs`.
- Root scripts: `app` → `node scripts/dev-electron.mjs`, `app:mock` → same with `--fake` (sets
  `HOWLNESS_FAKE_MODEL=1`). Update `dev-app.ps1` to call it and drop its process-name check.
- **Accept:** `npm run app` shows the UI from Vite within a few seconds of the command; a Svelte edit hot-reloads; a
  second `npm run app` focuses the first window instead of opening another.

### Phase 2 — Engine supervisor

- Port `boot_engine`, `wait_for_ready`, `kill_tree`, `start_in_background` and restart into `engine.ts`, with an
  `EventEmitter` for `engine-ready` / `engine-failed`. Kill the engine tree on `before-quit`.
- Unit tests: ready-line parsing, version comparison, the node candidate order.
- **Accept:** the UI boots against the supervised engine; *Restart harness* from the tray replaces it (new port) and
  the UI reloads onto it; quitting leaves no `node.exe` behind (check Task Manager / `tasklist`).

### Phase 3 — Native features

- Tray, close-to-tray, notifications, folder picker, open external, open data folder, key storage, CDP switch,
  navigation guards.
- **Accept:** each row of the parity map works in the window. Notifications appear with the name "howlness". A key
  saved in Settings survives a full quit and relaunch, and reaches the engine as `OPENROUTER_API_KEY`.

### Phase 4 — UI on the bridge

- `DesktopBridge` in `packages/protocol`. `boot.ts`: replace `isTauri()` with `isDesktop()` (`!!window.howlness`) and
  route `engineInfo`, `nodeStatus`, `onEngineReady`, `onEngineFailed` through the bridge. Do the same in
  `shell.ts`, `notify.ts`, `SettingsPage.svelte` and `store.svelte.ts`, and fix the comment in `src/main.ts`.
- Remove the four `@tauri-apps/*` dependencies. `git grep -i tauri apps/desktop/src` must return nothing.
- **Accept:** `npm run check` and `npm run test:unit` pass. The browser flow (`npm run dev:fake`) still works with
  no bridge present. Playwright e2e passes unchanged.

### Phase 5 — Harness applies shell changes (D8)

- **Accept:** in `npm run app`, edit the tray tooltip text in `electron/tray.ts`. The banner shows a pending shell
  change and *Restart & apply* relaunches the window with the new text, while Vite stays up. A syntax error in
  `main.ts` is refused by *Check* with the esbuild error, and the running app keeps working. `harness.test.ts`
  covers the `shell` area.

### Phase 6 — Packaging (D9)

- **Accept:** `npm run package` produces an NSIS installer. Install it and run it with Node removed from `PATH` and
  `HOWLNESS_NODE` unset: the engine starts on Electron's Node and existing sessions in
  `%APPDATA%\com.howlness.app` are listed. Record the installer size in the commit message.

### Phase 7 — Desktop test

- Add `e2e/desktop.spec.ts` using Playwright's `_electron.launch` against `dist-electron/main.cjs` with
  `HOWLNESS_FAKE_MODEL=1` and a temp `HOWLNESS_USER_DATA`. Assert that the UI loads, the engine is ready, and an
  `[ask]` message produces a question card. Add it to `npm run test:e2e`.
- This turns AGENTS.md rule 5 ("check the desktop window") from a manual step into a test for the basics.

### Phase 8 — Remove Tauri and update docs

- `git rm -r apps/desktop/src-tauri`; remove the `src-tauri` lines from `.gitignore`, add `dist-electron/` and
  `apps/desktop/build/engine/`, and remove the root `tauri` script.
- Point `scripts/create-shortcut.ps1` at `apps/desktop/build/icon.ico`.
- Replace WebView2 CDP wording in `apps/engine/src/ui/browser.ts`, `pi/ui-tools.ts`, `builtin.ts` and
  `test/helpers/chrome-cdp.ts` with `HOWLNESS_CDP_PORT`.
- Update README (dev, iterating table, harness table, packaging, tray) and AGENTS.md (rule 5, "only one window",
  Node conventions). Add a dated decision entry to `docs/PLAN.md`. Leave the history in `SPIKE.md` as is.
- The ignored 3.3 GB `apps/desktop/src-tauri/target/` stays on disk in the primary checkout: tell the user to delete
  it by hand.
- **Accept:** `git grep -i -E "tauri|cargo|webview2"` returns only historical docs (`SPIKE.md`, the PLAN entry).
  `npm run verify` is green. Land with `node scripts/worktree.mjs land electron-shell`.

## Outcome

Built on top of `main` at 6de322d (which already had the zoom hotkeys, ported to `before-input-event` plus Ctrl+wheel).

**Differences from the plan above**

- The work was done in a scratch clone and pushed as a branch: the machine that did it runs Linux against the Windows
  checkout, and a Linux `git worktree add` into that folder would write Linux-style paths into `.git`.
- `scripts/package-engine.mjs` no longer installs `@howlness/*` workspace packages (it already failed on them at
  6de322d; they are bundled into `main.mjs` anyway) and `electron-builder.yml` has a second `extraResources` entry for
  `engine/node_modules`, because electron-builder never copies a copied folder's root `node_modules`.
- Playwright's `page.keyboard` talks to the renderer over CDP and never reaches `before-input-event`, so the zoom test
  presses keys with `webContents.sendInputEvent`.
- `apps/desktop/electron/logic.ts` holds every decision that can be tested without Electron (launch spec, READY line,
  URL policy, zoom, tray label); `main.ts` only wires them.

**Verified on Linux (Electron 45.7.0, Node 24.23.0 inside it)**

- `npm run check` (0 errors, the same 4 warnings as before), `npm run test:unit` (555 engine + 88 UI and shell tests).
- `npm run test:integration`: 79 of 80. The failing one, "masks a stored secret in terminal output", runs
  `echo $env:TERM_TOKEN`, PowerShell syntax, so it cannot pass under bash; it is unrelated to this change.
- `e2e/desktop.spec.ts`, 6 tests in a real headless Electron window: the shell starts the engine and the page reaches it
  through `window.howlness`, a session round-trips an `[ask]` question, closing hides to the tray with the engine still
  up, the zoom hotkeys, one instance per data folder, and quitting stops the engine.
- `electron-builder --linux dir`: `app.asar` has only the page and the two bundles (6.8 MB), `resources/engine` has the
  engine and its production `node_modules` (281 MB). That packaged app starts, serves the page from `app://howlness`
  with the CSP header, has no Node integration in the page, and runs the engine from `resources` on Electron's Node.
  The unpacked Linux app is 562 MB, of which the Electron binary is 235 MB.

**Not verified (needs the Windows machine)**: the NSIS installer, the tray icon and its menu, native notifications,
DPAPI encryption of the key, file drops and the folder picker in a real window, the dev launcher and shortcuts
(`dev-app.ps1`, `create-shortcut.ps1`), and the Playwright suite in system Chrome (this machine has none). The checklist
below is that list.

## Manual check before landing

Run in the real window (`npm run app`), not the browser:

- [ ] Window opens at 1320×840 and cannot shrink below 1000×620
- [ ] Ctrl +, Ctrl -, Ctrl 0 and Ctrl+wheel zoom the page
- [ ] Chat streams; `[tool]` approval and `[ask]` question round-trip (mock model)
- [ ] File drop onto the composer attaches; a drop elsewhere does not navigate away
- [ ] Folder picker, external links, and Mermaid/markdown rendering work
- [ ] Notification when a session needs you; tray tooltip counts update
- [ ] Close hides to tray; left click shows; right-click menu works; Quit leaves no processes
- [ ] Settings key save survives relaunch
- [ ] Harness: UI edit hot-reloads, engine edit applies via banner, shell edit applies via banner
- [ ] `HOWLNESS_CDP_PORT=9333 npm run app` + `ui_open({ cdp: 'http://127.0.0.1:9333' })` attaches

## Risks

| Risk | Mitigation |
|---|---|
| Engine runs on Node 24 in production while tests ran on Node 22 | D1: bump `.tools/node` to the Electron Node line in Phase 0; run `npm run verify` on it |
| `@earendil-works/pi-tui` loads a native `.node` prebuild | It is N-API (ABI-stable across Node and Electron-as-Node); Phase 2 and Phase 6 boots prove it. If it fails, ship the pinned Node in `extraResources` and spawn that instead |
| Electron binary download blocked by a corporate proxy | `ELECTRON_MIRROR` / `ELECTRON_CUSTOM_DIR`; say so instead of retrying |
| Key re-entry after migration | Documented; `OPENROUTER_API_KEY` still works |
| Bigger installer, more RAM | Accepted trade-off; record the numbers in Phase 6 |
| Unsigned installer triggers SmartScreen | Unchanged from today |
