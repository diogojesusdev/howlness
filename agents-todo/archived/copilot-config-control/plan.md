# Copilot-aware Configure menu

## Goal
On the Copilot backend, the Configure page shows what the Copilot CLI itself has (skills and MCP servers,
including plugin and builtin ones) and enable/disable acts directly on Copilot. Under PI nothing changes.
Howlness-shipped items stay visible in both modes.

## Steps
1. Engine: `copilot/cli-resources.ts` runs `copilot skill list --json` / `copilot mcp list --json` and toggles with
   `copilot skill|mcp enable|disable <name>`. Routes `GET /api/copilot/cli-resources`, `POST /api/copilot/cli-resources/toggle`.
2. Keep howlness's own disabled state in step for `copilot`-origin items, so prompt injection and the MCP list passed
   in ACP `session/new` agree with the CLI.
3. Protocol types + store methods.
4. UI: backend-aware Skills and MCP tabs (CLI inventory grouped by source with On/Off, plus the Howlness group).
   Agents: Copilot has no agent on/off switch, so the tab stays as is and says so.
5. Unit tests with a fake `copilot` CLI; docs.

## Done
- Copilot backend: skill and MCP toggles change the CLI's own state (visible in `copilot skill list`).
- PI backend: Configure page unchanged.
- Howlness-shipped items still listed, locked on.
- Typecheck, unit tests, and a look at the page in the UI.
