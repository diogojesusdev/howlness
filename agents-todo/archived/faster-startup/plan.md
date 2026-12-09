# Faster start-up and a loader window

## Goal

`npm run app` (and the installed app) should get something on screen sooner, show a small animated loader
while the main window and the engine start, and be usable sooner. Measured on this machine before the change,
from launching `npm run app:mock`: Vite ready ~1s, window visible ~6.0s, engine ready ~7.4s (the app is only
usable then).

## Why

- The dev launcher waited for Vite before starting Electron, and the first window only appeared once the page
  had loaded; it then sat half-connected until the engine answered.
- In dev the engine runs through tsx, about 2s slower per boot than starting one bundle (4.0s vs 2.2s).

## Steps

1. **Loader window.** A small frameless window shown as soon as Electron is ready, with an animated ring and a
   status line in the app's palette. The main window is built hidden; the loader gives way once the page has
   painted and the engine has answered (ready or failed), or after a bounded wait.
2. **Start the engine earlier**, before the window and tray are built.
3. **Dev launcher in parallel.** Start Electron at once and let the shell wait for the dev server itself;
   pre-transform the page entry when Vite starts.
4. **Dev engine bundle.** esbuild the engine into `.dev-cache/engine.mjs`, kept rebuilt on change, so every
   engine (re)start boots from one file. Fall back to tsx if the bundle cannot be built.
5. Add `[startup]` timing lines so the numbers can be re-measured.

## Done when

- A loader is visible well before the old first window, and the app window replaces it fully connected.
- The app is usable noticeably sooner than 7.4s from launch in dev (re-measure with the `[startup]` lines).
- `npm run verify` and `e2e/desktop.spec.ts` pass; the harness still applies an engine edit on restart.

## Not verified yet

- The first launch after an install or build (a cold Defender scan) is much slower than later ones; the loader
  covers it but this does not make it faster.
- Native look of the loader on other DPI scales or a second monitor.

## Result

Measured from launching `npm run app:mock`, warm machine, three runs each:

| | before | after |
|---|---|---|
| something on screen | window at ~6.0s | loader at ~3.4s |
| app usable (engine ready) | ~7.4s | ~4.5s |

The loader paints about 2s after Electron is ready (renderer start-up); that part is not reduced.
Installed build, warm: loader reveals the connected app at 3.6-4.9s. First launch after a build: engine ready took
21s (new files being scanned), later launches did not.
