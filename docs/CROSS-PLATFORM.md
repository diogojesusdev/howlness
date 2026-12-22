# Running howlness on Windows, macOS and Linux

Windows is where howlness was built and is still the most tested platform. This page records what already works
elsewhere, what was changed to make macOS (and Linux) first-class, and what is still open.

## Where it stood

An audit of the code (December 2026) found that most of the app was already portable:

| Area | State before |
|---|---|
| Engine (`apps/engine`) | Portable. Data dir, shells (`/bin/sh`, `$SHELL`, zsh/bash/fish), the Terminal tab (node-pty prebuilds for macOS), process trees (`SIGTERM`/`SIGKILL` vs `taskkill`), ports (`lsof` vs `netstat`), `open`/`xdg-open`, Homebrew paths for CLI detection, Copilot CLI paths, `.ps1` checks through `pwsh`. |
| Page (`apps/desktop/src`) | Portable. Shortcuts accept Cmd as well as Ctrl. |
| Shell (`apps/desktop/electron`) | Ran, but with macOS gaps: no `activate` handler (clicking the Dock icon after closing the window showed nothing) and a 512 px tray image in the menu bar. |
| Launcher (`packages/launcher`) | Installed and started the app, but on macOS put its files under `~/.local/share`, looked for the app's data in `~/.config` (Electron keeps it in `~/Library/Application Support`, so `uninstall --purge` missed it), and created no way to start the app again other than `npx howlness`. |
| Dev tooling (`scripts/`) | `npm run app` was a PowerShell script; the pinned Node was always `.tools/node/node.exe`. |
| Packaging | `electron-builder.yml` had only a Windows (NSIS) target. |
| CI | Windows runners only. |

## What changed

1. **Shell, macOS lifecycle.** `activate` (Dock click, re-opening from Finder) shows the window again; the tray image
   is scaled to menu-bar size (18 px) and to 16 px on Linux.
2. **Launcher paths.** On macOS the launcher lives in `~/Library/Application Support/howlness`, and the app's data is
   looked for in `~/Library/Application Support/com.howlness.app`, where Electron actually puts it. Linux keeps the XDG
   locations (they already matched Electron there).
3. **Launcher app entry.** Besides the Windows Start-menu shortcut, the launcher writes
   `~/Applications/howlness.app` on macOS (a minimal bundle whose executable runs the launcher with the same Node) and
   `~/.local/share/applications/howlness.desktop` on Linux. Both are rewritten only when what they point at changed,
   and `uninstall` removes them. `HOWLNESS_START_MENU` still overrides the folder (used by tests).
4. **Dev tooling.** `npm run app` / `app:mock` go through `scripts/dev-app.mjs`: on Windows it runs the existing
   PowerShell script unchanged; elsewhere it does the same checks and starts `scripts/dev-electron.mjs`. The pinned Node
   is found by `scripts/lib/pinned-node.mjs` (`.tools/node/node.exe` on Windows, `.tools/node/bin/node` elsewhere).
5. **Packaging.** `electron-builder.yml` has `mac` (dmg + zip) and `linux` (AppImage) targets, and
   `npm run package` picks the one for the machine it runs on.
6. **Icons on macOS.** The launcher wraps the payload's 512 px `icon.png` in `howlness.app/Contents/Resources/howlness.icns`
   (no macOS tools needed), and the shell sets the Dock icon, which would otherwise be Electron's logo.
7. **No Terminal tab on Linux** (see below).
8. **CI.** `.github/workflows/cross-platform.yml` runs `npm run check` and the unit suites on macOS and Linux. It is
   informational (`continue-on-error`) until it has been green for a while, so it never blocks a release.

9. **Window buttons.** The top bar keeps its left end clear for the Mac's close, minimise and zoom buttons.
10. **Tools from the shell.** At start-up the engine asks the user's interactive login shell for its `PATH`
    (`apps/engine/src/shell-path.ts`), so what `.zshrc` adds (`nvm` and the like) is found when the app is opened from
    the Dock.
11. **Commands written on Windows** run `.ps1` through `pwsh` and refuse Windows-only programs with the reason
    (ADR-0041).
12. **VS Code** is found inside `/Applications` when `code` is not on `PATH`, and Settings → App can name another path.
13. **Wording.** Shortcut hints read ⌘ and "Explorer" reads "Finder".
14. **Smoke tests on macOS** run on every push, reporting only (ADR-0042).

## Not done yet (needs a Mac or an account)

- **Nobody has used these changes on a Mac.** They were written on Windows. CI runs the checks and the browser smoke
  set there, but not the desktop window: a manual `npx howlness` on a Mac is the real check.
- **No signed download** (ADR-0040). A dmg built by `npm run package` is unsigned, so Gatekeeper refuses it unless it
  is opened with right-click → Open. The npm route (`npx howlness`) is not affected: npm downloads Electron's own
  signed build.
- **`npm run shortcut`** (the desktop shortcuts for the dev window) stays Windows-only.
- **The Terminal tab is not offered on Linux.** The published payload is JavaScript plus `node-pty`, whose npm package
  carries prebuilt binaries for Windows and macOS only; on Linux it would have to compile, which `--ignore-scripts`
  skips. The engine reports `terminal: false` in its state there (`terminalSupported()` in `apps/engine/src/pty.ts`)
  and the page hides the tab. Shipping a Linux prebuild would let it come back.
