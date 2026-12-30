# ADR-0114: Installed Copilot plugin MCP servers are a first-class origin, switched and trusted in howlness and usable on every backend

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** the user's report that the MCP servers of installed Copilot plugins (`pv-facilitator`, `token-core`, e.g. `figma`) were not visible in howlness and the decision that they should be usable on every backend, including DeepSeek; ADR-0061, ADR-0100, ADR-0105; `apps/engine/src/mcp.ts`, `apps/engine/src/copilot/resources.ts`, `apps/engine/src/resource-state.ts`, `apps/engine/src/pi/mcp.ts`, `apps/engine/src/capabilities.ts`, `packages/protocol/src/index.ts`, `apps/desktop/src/lib/resourceSources.ts`, `apps/desktop/src/lib/resourceOrigin.ts`

## Context

Installed Copilot plugins live in `~/.copilot/installed-plugins/<marketplace>/<plugin>` and declare MCP servers in the
file named by their `plugin.json` `mcpServers` pointer (usually `.mcp.json`, sometimes with a `.mcp.json` fallback).
On the Copilot backend the CLI already found and launched them, so `copilot mcp list --json` listed them under
`Plugin · <plugin>`. Howlness's own MCP scan read only `~/.copilot/mcp-config.json`, the user's library file and the
project files, so plugin servers were missing from Configure on every backend and unavailable to PI sessions
(DeepSeek/OpenRouter). The plugin files also use `$VAR` references and `${COPILOT_PLUGIN_ROOT}` paths that howlness's
`${VAR}` expander did not resolve, and they mark servers with `"disabled": true`.

## Decision

1. Plugin MCP servers are a distinct origin, `plugin`, in the protocol, engine and Configure (asset and MCP origins
   include `plugin`). They are listed under their plugin's tab (`Plugin · <plugin>`), never merged into the Copilot
   personal file's origin.
2. Howlness scans the plugin roots the way Copilot does — following junctions/symlinks, reading the manifest pointer or
   `.mcp.json` fallback, and keeping the first declaration of a name across sorted plugins (so the collision on
   `mcp-atlassian` resolves to `pv-facilitator`). Source precedence by name is: Copilot's personal file, then plugins,
   then the user's library, then project files.
3. Plugin definitions are read-only to howlness: Configure offers switch and trust, not edit or delete. Turning a
   server on is the explicit trust go-ahead, as with a project server; until then a session never starts it. A server
   the plugin ships with `disabled: true` (`definedOff`) can be switched on by the user, which records the override in
   howlness's resource state.
4. At session and probe time, plugin entries expand `${COPILOT_PLUGIN_ROOT}` (and `PLUGIN_ROOT`/`CLAUDE_PLUGIN_ROOT`)
   to the plugin folder and resolve both `$VAR` and `${VAR}` references in env, args, cwd, url and headers, including
   values defined in the entry's own `env`. PI sessions receive `plugin` entries with `global` scope, so enabled
   plugin servers are callable on every backend.
5. On the Copilot backend the CLI still owns execution of plugin servers: the engine excludes plugin entries from the
   ACP session list, the deferred gateway and the capability snapshot when the CLI's list is available, and the CLI's
   `Plugin · <plugin>` rows remain the single source there.

## Why / alternatives considered

The user wants plugin-provided MCP tools (`figma`) in a DeepSeek session, not only on the Copilot backend. A separate
origin keeps the plugin folder immutable and prevents an edit or delete from targeting howlness's own or the user's
`mcp-config.json`. Reading plugin definitions only through `copilot mcp list` was rejected because it exists only when
the Copilot CLI is installed and does not feed PI sessions. Treating plugin entries as trusted by default was rejected:
a plugin can run any command and reference environment secrets, so the existing trust gate must apply.

## Consequences

- Plugin MCP servers appear under `Plugin · <plugin>` tabs with working switches and the trust button on every backend,
  and an enabled, trusted plugin server reaches PI sessions with its paths and environment references expanded.
- Plugin definitions cannot be edited or deleted in howlness; the user edits the plugin or switches the server off here.
- The plugin scan and expansion are pure howlness behaviour; the Copilot CLI keeps its own plugin launching, so no
  server is started twice on that backend.
