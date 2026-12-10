# Rail: selecting a repo/folder keeps the others open

## Goal

In the "Repos & folders" rail, a repo or folder is open by default only while it is selected, so selecting another one
folds the previous one and hides its sessions. Reported by the user on 2026-12-10: selecting a folder must not collapse
the others.

## Steps

1. A repo or folder that gets selected stays open after another one is selected; only the user's caret closes it.
2. The open/closed state of each repo or folder is remembered on this machine (localStorage), so a reload does not
   fold everything either. Removed scopes drop out of it.

## Done means

- Selecting folder B after folder A leaves A's sessions visible; the caret still folds and unfolds either.
- `npm run verify` passes; looked at in the running app.
