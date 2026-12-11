# Fix workspace header selection

## Goal
Clicking an inactive workspace selects and expands it even when its rail section was already expanded. Only clicking the active, expanded workspace folds it without fetching data.

## Steps
1. Correct the regression test to distinguish active selection from rail expansion.
2. Update the header click decision without changing cached reads or caret behavior.
3. Verify selection, folding, and cached revisits in Chrome and Electron.

## Done
Inactive expanded and collapsed workspaces select on the first click. Active workspaces toggle their section without repeating data requests. Land through the worktree script.
