# Responsive Workspaces header

## Goal

In a narrow Workspaces rail the header actions (Add, Import from Copilot, collapse) wrap instead of clipping, so the collapse button is always reachable. The collapse button matches the other buttons' height.

## Steps

1. Let .hz-head-actions shrink and wrap.
2. Size .hz-collapse with the shared control height.
3. Check a narrow rail in the browser and the Electron window.

## Done

Collapse stays visible at the narrowest rail width and is the same height as Add.

