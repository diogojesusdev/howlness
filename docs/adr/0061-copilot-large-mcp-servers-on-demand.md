# ADR-0061: On the Copilot backend, large MCP servers are reached on demand through a gateway

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** the user's report that Copilot-backend sessions are slow and their choices in conversation (2026-12-28):
  "search + call" gateway, no mid-session unloading, servers with more than 20 tools on demand by default with a
  per-server override, and no CLI status re-check before every new session; measurements in that conversation;
  `apps/engine/src/copilot/lazy-mcp.ts`, `apps/engine/src/copilot/host.ts`, `apps/engine/src/sessions.ts`

## Context

The Copilot CLI sends the full schema of every tool of every MCP server it has loaded on every model call. With the
user's servers (Atlassian 96 tools, Kubernetes, Figma, GitHub) a one-line prompt sent about 86k input tokens and took
6.6–7.6 s; with those servers off it sent about 30k and took 2.9–4.7 s. The CLI has no lazy tool loading of its own.
Separately, starting a session waited on a fresh `copilot --version` plus a throwaway session whenever the cached
CLI status was older than 60 s.

The user proposed letting agents load a server's tools when they need them and unload them mid-session. Unloading was
rejected: changing the tool list mid-session breaks the provider's prompt cache, and the tool descriptions already in
the history stay in context anyway.

## Decision

- A Copilot session gets two engine tools, `mcp_find_tools` (search by words, or list one server; returns input
  schemas) and `mcp_call_tool` (run one), over the engine's per-session MCP endpoint, whenever some server is reached
  on demand. The engine itself connects to those servers (stdio or HTTP with fixed headers) and pools the connections.
- A CLI server (from `copilot mcp list`) is on demand when its tool list, read once by the engine and cached in
  `copilot-mcp-tools.json` in the data folder, has more than 20 tools. The CLI is then started with
  `--disable-mcp-server <name>` for it. `copilot-mcp-exposure.json` in the data folder (`{"<server>": "direct" |
  "deferred"}`) overrides the default per server; it applies on the next CLI start.
- Built-in servers and HTTP servers without fixed headers (OAuth, the CLI's own login) always stay with the CLI: only
  it can reach them. A server whose command needs a variable nobody set stays with the CLI too.
- The user's own howlness servers with `exposure: "deferred"` go through the same gateway instead of `session/new`.
- Each `mcp_call_tool` is judged as the server's own tool (`<server>-<tool>`): policy, workspace switches, disabled
  tools, hooks and the approval card, as for a server the CLI loads itself. A server switched off in the workspace is
  not offered.
- No tool is ever removed mid-session.
- Starting a session no longer waits on a CLI status check when the cached status was good; a stale one is
  re-checked in the background.

## Why / alternatives considered

- Search + call keeps the tool list fixed for the whole session (prompt cache intact) and costs two short tool
  descriptions instead of every schema. Typical calls take one extra round trip (find, then call).
- Mid-session enable/disable of servers (the user's first idea): rejected as above.
- Asking the CLI to load servers lazily: not supported by the CLI.
- A threshold of 20 tools: the user's choice; small servers stay direct because one search round trip costs more
  than their schemas.

## Consequences

- The first CLI start after a new server appears still loads it directly; the engine reads its tool list in the
  background and restarts the CLI (when no turn runs) with the server on demand from then on.
- The CLI process is shared, so a server on demand is on demand for every Copilot session.
- There is no UI for the per-server choice yet; it is the JSON file. Adding a switch to Configure → MCP is the natural
  next step.
- Results of gateway calls are not marked untrusted, the same as tools the CLI calls directly.
