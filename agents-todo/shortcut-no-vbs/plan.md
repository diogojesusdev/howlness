# Dev shortcuts without the VBS launcher

## Goal

The `howlness (dev)` / `howlness (dev, mock)` desktop shortcuts start the app the way `npm run app` does: PowerShell
running `scripts/dev-app.ps1` in a visible console. No `wscript.exe` / `launch.vbs`, which endpoint protection flags as
a script-host loader running from AppData.

## Steps

1. `scripts/create-shortcut.ps1`: point shortcuts (and dev pins) at `powershell.exe -File scripts/dev-app.ps1 [-Fake]`,
   stop writing `launch.vbs`, delete an existing one (and the old `dev.log`).
2. `scripts/dev-app.ps1`: drop the `-Hidden` mode (no caller left).
3. Electron shell: the dev window's relaunch command runs the same PowerShell command instead of wscript.
4. README / DISTRIBUTION docs.

## Done

Shortcuts open a console running the harness; `%LOCALAPPDATA%\howlness\launch.vbs` is gone; desktop unit tests pass.
