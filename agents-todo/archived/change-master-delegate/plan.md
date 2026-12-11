# Change master delegates (Copilot backend)

## Goal
A change master (or orchestrator) on the Copilot backend must create, configure and message sessions and run
OpenSpec stages. Today it refuses ("I can't start or message sessions").

## Cause
Copilot sessions got none of howlness's coordination tools, and the prompt told the agent it cannot use them.

## Steps
1. Serve the session and OpenSpec tools over the engine's per-session MCP endpoint (`/mcp/:sessionId`).
2. Auto-approve those engine tools in the Copilot approval path.
3. Use the tools-enabled change master / orchestrator prompt for Copilot, with a note on MCP tool naming.
4. Tests and `docs/COPILOT-BACKEND.md`.

## Done
- `tools/list` on the MCP endpoint lists `start_session`, `message_session`, `configure_session`, `list_sessions`, `openspec_run_stage`, ...
- A Copilot change master prompt no longer says it cannot start sessions.
- Unit and integration suites pass.
- Not verified: a real Copilot CLI (tool naming, `mcpServers` support).
