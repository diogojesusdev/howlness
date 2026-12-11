# Import Copilot app sessions

## Goal

Let users discover and import their GitHub Copilot desktop app sessions into howlness from the workspace sidebar.

## Steps

1. Inspect Copilot desktop session storage and howlness session persistence.
2. Detect the desktop app independently of the CLI and provide an import flow.
3. Preserve session history and workspace associations safely, with focused tests.
4. Verify the desktop experience and archive this plan before landing.

## Done

The sidebar offers import only when the Copilot desktop app is detected. Imported sessions appear in the right workspaces without changing the source sessions, and failures are clearly reported.
