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
