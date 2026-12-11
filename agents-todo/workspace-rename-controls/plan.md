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
