# Import from Copilot CLI

## Goal
In the MCP servers section (next to "Import JSON"), add three one-click buttons that copy everything from the local
GitHub Copilot CLI folder (`~/.copilot` or `COPILOT_HOME`) into the user's howlness library: one for MCP servers,
one for skills, one for agents.

## Steps
1. Protocol: `CopilotImportKind`, `CopilotImportRequest` (kind, overwrite?, dryRun?), result reuses `BulkInstallResult`.
2. Engine: `apps/engine/src/copilot/import.ts` reads the CLI folder and feeds the existing `bulkInstallSkills`
   (one skill at a time, so batch limits never trip), `bulkInstallAgents` and `importMcpDetailed`.
   Route `POST /api/copilot/import`.
3. UI: three buttons in `McpServers.svelte` showing the CLI's counts; disabled when the folder or kind is empty;
   a toast summarises added / replaced / skipped (existing names are skipped, never overwritten).
4. Unit test for the engine function with a temp `COPILOT_HOME`.

## Done
`npm run verify` passes, buttons checked in the running UI, landed on main.
