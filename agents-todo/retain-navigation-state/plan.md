# Retain navigation state

## Goal

Make returning to Workspace and PR Reviews feel responsive by avoiding unnecessary reloads while keeping data current.

## Steps

1. Trace navigation and data loading to identify repeated work.
2. Retain appropriate state across navigation and preserve refresh behavior.
3. Add focused regression coverage and verify the affected UI.

## Done

Returning to a previously visited view avoids unnecessary reloads without losing updates, and relevant checks pass.
