# Fix workspace header selection

## Goal
Clicking an inactive workspace selects and expands it even when its rail section was already expanded. Only clicking the active, expanded workspace folds it without fetching data.

## Steps
1. Correct the regression test to distinguish active selection from rail expansion.
2. Update the header click decision without changing cached reads or caret behavior.
3. Verify selection, folding, and cached revisits in Chrome and Electron.

## Done
Inactive expanded and collapsed workspaces select on the first click. Active workspaces toggle their section without repeating data requests. Land through the worktree script.

## Completed
The header now checks active selection before folding. Inactive headers always expand and select; active collapsed headers reopen without fetching. Cached reads and caret behavior are unchanged.

The revised browser regression failed before the fix. It then passed in both Chrome and Electron, covering inactive expanded/collapsed selection, active folding/reopening, and unchanged request counts. The desktop screenshot and error logs were checked. Full engine/integration suites were not run manually; the landing gate selects the checks for this desktop change.
