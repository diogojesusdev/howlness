# Fast dev launch from the desktop shortcut

## Goal

Launching howlness from the `howlness (dev)` desktop shortcut shows the loader at once, then takes close to a
minute before the main window appears. A recent `%LOCALAPPDATA%\howlness\dev.log` shows:

- shell + engine ready at ~2.7 s
- `VITE ready in 21042 ms`, then `[optimizer] scanning dependencies… bundling dependencies…`
- main window ready to show at ~56 s

## Cause

Every worktree links the primary checkout's `apps/desktop/node_modules`, so every worktree's Vite shares one
dependency cache in `apps/desktop/node_modules/.vite`. Vite's cache hash includes `config.root`, which differs per
worktree, so any worktree session running Vite invalidates the primary's cache (stale `deps_temp_*` folders are the
trace). The next shortcut launch re-bundles every dependency (~42 MB, lucide + mermaid + tiptap) before the page can
load. Vite is also started only after the shell and engine bundles are built, so it starts late.

## Steps

1. `apps/desktop/vite.config.ts`: put Vite's cache in this checkout's own `.dev-cache/vite` (ignored), so worktrees
   no longer evict each other's cache.
2. `scripts/dev-electron.mjs`: spawn Vite first, so it starts in parallel with the esbuild builds.
3. Splash: give the loader a taskbar entry, so it does not seem to vanish when another window covers it.
4. Measure a launch (`HOWLNESS_TRACE_STARTUP`) before/after with a throwaway `HOWLNESS_USER_DATA`.

## Done when

A second launch after another worktree has run Vite does not re-optimize dependencies, the main window shows in
seconds rather than a minute, and `npm run verify` passes.
