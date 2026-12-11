# Cache workspace switching

## Goal
Reuse recent workspace checks when switching between workspaces. Clicking an expanded workspace closes it without loading data.

## Steps
1. Trace workspace selection and the checks it starts.
2. Cache recent checks per workspace and share requests already in flight.
3. Make the workspace header toggle expansion before selecting.
4. Add focused regression tests and check the desktop UI.

## Done
Repeated workspace visits reuse fresh checks, expired checks refresh, and closing a workspace makes no selection request. Land the completed change through the worktree script.

## Completed
Recent reads are cached per API path and concurrent readers share one request. Failures are retried, mutations and OpenSpec events clear old reads, and manual refresh stays fresh. Workspace headers fold without selecting or fetching, including an expanded workspace that is not currently selected.

Eight cache unit cases and eight related browser/Electron UI regressions passed. Desktop type checks passed. The full engine and integration suites were not run manually; the landing gate selects the checks for this desktop change.
