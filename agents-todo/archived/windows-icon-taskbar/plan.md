# windows-icon-taskbar

## Goal

On Windows the howlness window shows Electron's default icon in the taskbar, and launching it from the pinned
"howlness (dev)" shortcut adds a second, separate taskbar button instead of lighting up the pin.

## Cause

- The shell calls `app.setAppUserModelId('com.howlness.app')`, but the dev shortcuts (`npm run shortcut`) start
  `wscript.exe launch.vbs` and carry no AppUserModelID. Windows groups the window under its explicit ID and the pin
  under wscript's, so they never meet.
- With an explicit ID and no shortcut carrying it, the taskbar takes the button's icon from the process exe:
  `electron.exe` in development, hence the Electron logo even though `BrowserWindow.icon` is set.

## Steps

1. One AppUserModelID per build flavour: `com.howlness.app` packaged (= `appId` in electron-builder.yml, which the
   NSIS installer stamps on its shortcuts), `com.howlness.app.dev` for the dev window, so a dev pin and an installed
   pin never steal each other's windows.
2. Per-window app details (`win.setAppDetails`): ID, relaunch icon (`icon.ico`) and, in development, the relaunch
   command (the dev launcher), so the button shows the howlness icon and pinning the running window works.
3. `scripts/create-shortcut.ps1` stamps `System.AppUserModel.ID = com.howlness.app.dev` on the desktop shortcuts and
   on pinned taskbar / Start copies (existing pins are updated in place).
4. Check the icon assets (multi-size `.ico` with 256 px) and the packager config.

## Done

- The dev window shows the howlness icon in its title bar and taskbar, and starting it from the pinned shortcut
  lights up the pin instead of adding a button.
- A packaged build (`npm run package -- --dir`) has the howlness icon on its exe and the same behaviour.
- `npm run verify` passes; landed on `main`.
