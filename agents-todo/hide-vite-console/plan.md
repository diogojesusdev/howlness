# Hide the Vite console in the detached dev launch

## Goal
The desktop shortcut leaves a blank `node.exe` terminal open while the app runs.

## Cause
`dev-launch.mjs` starts `dev-electron.mjs` detached, so it has no console. `dev-electron.mjs` spawns Vite
(a console program) without `windowsHide`, and Windows gives it a new, visible console. Closing that
window kills Vite (`Vite exited with 3221225786`).

## Steps
1. Spawn Vite and Electron with `windowsHide: true` in `scripts/dev-electron.mjs`.
2. Launch through the desktop shortcut and check no terminal stays open.

## Done
Shortcut launch: only the short-lived launcher console appears and closes; no console remains while the app runs.
