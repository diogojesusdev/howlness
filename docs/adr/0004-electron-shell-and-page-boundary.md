# ADR-0004: Electron shell, single window, engine on Electron's Node, page behind `window.howlness`

- **Status:** Accepted
- **Date:** 2026-12-09 (D4 revised and E1–E5; the page stack D3 was chosen 2026-12-08)
- **Sources:** `docs/PLAN.md` §1 D3, D4, D9; `docs/PLAN.md` §13 E1–E5 (2026-12-09); [`docs/ELECTRON-MIGRATION.md`](../ELECTRON-MIGRATION.md); [`AGENTS.md`](../../AGENTS.md) §2

## Context

The original plan (D4) had a Tauri 2 shell in Rust (window, tray, notifications, file dialogs, updater, keyring,
engine supervisor) and required Node ≥ 22.19 on the machine (D9, O1). The shell rewrite (2026-12-09,
`ELECTRON-MIGRATION.md`) replaced it: E1 — the Rust shell was the only part that needed a compile step, a 3 GB
`target` folder and a second toolchain, for a thin supervisor, tray and keyring wrapper; shell and page now share one
language and one fast loop (esbuild bundles the shell in milliseconds). E2 — the engine runs on Electron's own Node,
started with `ELECTRON_RUN_AS_NODE=1` in development and installed, so the two cannot differ and nothing has to be
installed; Node ≥ 22.19 is now only needed to develop and test. E3 — self-restart/relaunch was removed: a shell
change takes effect when the user relaunches the window. E4/E5 — the API key moved to `safeStorage`, data folder
stayed `%APPDATA%\com.howlness.app`. The page itself is a Vite + Svelte 5 + TypeScript SPA (D3).

## Decision

- **The Electron desktop window is the product.** The browser dev server (`dev` / `dev:fake`) exists for parallel
  sessions and tests; a feature that only works in the browser is not done.
- **Page boundary:** the page is served as `app://howlness` with a CSP header; new windows and navigation away from
  the app are refused, and only web and mail links open externally. The page never touches Node: everything native
  goes through `window.howlness` (`apps/desktop/electron/preload.ts`, typed as `DesktopBridge` in
  `packages/protocol`).
- **One window, one data folder:** the shell sets the engine's data directory itself (`%APPDATA%\com.howlness.app`, or
  `HOWLNESS_USER_DATA` for a throwaway copy) and starts the engine on a random port, so `HOWLNESS_DATA_DIR` and
  `HOWLNESS_PORT` have no effect on it; a single-instance lock on the folder makes a second launch just focus the
  first window.
- **Engine runtime:** the engine runs on Electron's Node in `ELECTRON_RUN_AS_NODE` mode and clears that variable from
  its own environment at start-up (`apps/engine/src/runtime.ts`); code that spawns `process.execPath` goes through
  `withNodeMode()`. `HOWLNESS_NODE` pins a different Node for the dev engine only.

## Why / alternatives considered

Rejected: Tauri 2 (second toolchain and compile step for a thin supervisor; E1); requiring a system Node in
installed copies (two runtimes that can drift; D9/E2); a page with Node access (native surface must stay small and
typed through one bridge).

## Consequences

- Anything rendering, handling files or using browser APIs is checked in the browser for the branch and needs the
  user to look in the desktop window for Electron behaviour; a session never launches the window itself
  ([ADR-0002](0002-never-touch-the-running-app.md)).
- A change to `apps/desktop/electron` takes effect only after a relaunch; `.dev-cache/page` is reused by the desktop
  shortcut when it matches the page sources, otherwise Vite builds it in the background.
- The PI runtime cannot be imported outside the adapter directory ([ADR-0005](0005-pi-pinned-and-isolated.md)).
