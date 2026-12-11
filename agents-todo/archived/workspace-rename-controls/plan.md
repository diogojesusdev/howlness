# Workspace rename controls

## Goal
Double-clicking a workspace does not start renaming. Renaming from the actions menu has explicit cancel and confirm icons.

## Steps
1. Remove the double-click rename shortcut and its hint.
2. Add cancel/confirm controls, retain Enter/Escape, and avoid saving on blur.
3. Keep rename failures visible and allow retry.
4. Verify the workspace rename flow in Chrome and Electron, then land.

## Done
Double-click never opens the rename input. Cancel leaves the name unchanged; confirm saves it. Blur never saves accidentally. Keyboard actions and cached workspace navigation still work.

## Completed
Workspace headers no longer have a double-click rename handler or hint. The menu editor focuses the name and shows cross/check icons; blur does not save. Enter confirms, Escape cancels, empty names cannot be saved, and errors keep the editor available for retry.

Four focused Chrome/Electron tests passed, covering rename and cached navigation. The desktop screenshot and error logs were checked. Full engine/integration suites were not run manually; the landing gate selects checks for the desktop change.
