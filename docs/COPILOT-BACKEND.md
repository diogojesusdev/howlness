# Copilot CLI backend

**Status:** implementation plan, v1 · 2026-12-08
**Companion to:** [PLAN.md](PLAN.md), [GAP-ANALYSIS.md](GAP-ANALYSIS.md), [COPILOT-SDK-SPIKE.md](COPILOT-SDK-SPIKE.md)

howlness is built on PI + OpenRouter. Enterprise users have GitHub Copilot licences, not OpenRouter keys.
This document adds a **second backend**: a session can run against the locally installed GitHub Copilot CLI
instead of OpenRouter, selected in Settings. OpenRouter stays the default and the main focus; the Copilot
backend is a compatibility path for licensed users.

## 1. Decision: ACP, not per-turn `copilot -p`

The Copilot CLI exposes two programmatic interfaces:

| | `copilot --acp` (Agent Client Protocol) | `copilot -p --output-format json --stream on` |
|---|---|---|
| Process model | one long-lived server, many sessions (`session/new`, `session/load`) | one process per turn, resume by `--session-id` |
| Streaming text/thinking | `agent_message_chunk`, `agent_thought_chunk` | `assistant.message_delta`, reasoning deltas |
| Tool cards | `tool_call` / `tool_call_update` (kind, title, diff/content, status) | `tool.execution_start/complete` |
| **Approvals** | **`session/request_permission` can block the tool call until the user answers** | no channel: pre-authorise with flags, or run with `--allow-all-tools` |
| Questions | `elicitation/create` (CLI ≥ 1.0.115, when the client advertises form elicitation) | no answer channel in `-p` |
| Stop | `session/cancel` → `stopReason: cancelled` | kill the process |
| Models / effort | `session/new` → `configOptions` (`model`, `reasoning_effort`, …) + `session/set_config_option` | flags only |
| Context usage | `usage_update {used,size}` (verified on 1.0.92) | usage events in JSONL |
| Cost | no cost field on the wire; tokens from `usage_update`, credits from the CLI's own usage checkpoints (§7) | `session.usage_checkpoint.totalNanoAiu` |
| Maturity | public preview | stable |

**We implement ACP.** It preserves the two features that make howlness's chat different from a terminal:
blocking approval cards and blocking questions. Per-turn JSON mode cannot gate a tool call after it starts,
which would quietly turn "safe" mode into `--allow-all-tools` — a security regression we refuse to ship.
The credit figure comes from the CLI's own event log, not from the ACP stream, and the UI labels it as AI
credits instead of inventing dollars.

Reference: <https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server>
and the local wire probe captured while building this (`initialize`, `session/new`, `session/prompt`,
`session/request_permission`, `agent_message_chunk`, `agent_thought_chunk`, `tool_call`,
`tool_call_update`, `usage_update`, `session/load`, `session/cancel`).

## 2. Architecture

```
SessionHost (unchanged app-owned layer: timeline, meta, questions, approvals, queue, plan, skills, scopes)
   │
   ├─ backend 'openrouter' ── pi/ (PI SDK in-process, unchanged default)
   │
   └─ backend 'copilot' ───── copilot/  (new)
                              ├─ host.ts     resolve binary, status probe, one long-lived
                              │              `copilot --acp --stdio`, session registry
                              ├─ acp.ts      NDJSON JSON-RPC 2.0 client over the child's stdio
                              ├─ session.ts  session/new | session/load, prompt, cancel,
                              │              config options, replay suppression, update mapping
                              └─ policy.ts   ACP permission request → our approval policy
```

- **One lazy ACP server per Fusion tier** ([ADR-0092](adr/0092-copilot-fusion.md)). With CLI 1.0.124 or
  newer the default is Copilot Fusion High. High also runs the catalog probe and new sessions using specific
  models. Standard and Max start only when selected. The Effort picker selects the tier. Existing choices of low
  or medium become standard and xhigh becomes high. The previous Auto preference follows Fusion, including in
  the allowed models list. Older CLIs keep Auto and use one server without Fusion flags.
- ACP still calls Fusion `auto` and offers no tier setting ([copilot-cli#5354](https://github.com/github/copilot-cli/issues/5354)).
  Launch with `--model fusion --fusion-tier <standard|high|max>`. The app uses `copilot/fusion`, sends `auto`
  through `session/set_config_option` and reads the tier from the server selection. Switching tier closes
  the wire session, then uses `session/new` before the first prompt or `session/load` once the CLI has history.
  A running turn finishes on its current tier. Message details use the actual models and efforts from
  `session.usage_record` when available. Named models keep their own `reasoning_effort` choices.
- **Nothing PI is replaced.** The app-owned layer in `SessionHost` (timeline, questions, approvals,
  queue, retries, scopes, worktrees, skills history, plan) is reused. Only the agent loop is swapped.
- **Session records carry `backend`** and `copilotSessionId`, so a session resumes on the backend that
  created it, across engine and app restarts (`session/load`).
- **Status is probed, not guessed**: `copilot --version`, then `initialize` + a throwaway `session/new`.
  A signed-in account returns models/configOptions; a signed-out CLI returns a session with no models
  (`configOptions` only `mode`/`allow_all`), which is what the probe reports. No token ever touches
  howlness: the CLI owns its own login (`copilot login`), including GHEC data-residency hosts.
- **No new Rust**: the engine spawns the CLI itself. A manual path setting covers GUI-PATH misses; no
  Credential Manager entry is needed. Restarting the engine is **not** needed to switch backends, because
  the Copilot host initialises independently of PI's ModelRuntime.

## 3. Feature mapping (honest list)

| howlness feature | Copilot backend | Notes |
|---|---|---|
| Streaming text, thinking | ✅ | `agent_message_chunk`, `agent_thought_chunk` |
| Tool cards (title/args/status/result/diff) | ✅ | `tool_call`, `tool_call_update`; diff blocks become text |
| Approval cards (once/session/always/deny) | ✅ | `session/request_permission`; our policy classifies first; deny patterns and sensitive paths still apply; decisions map to options. The CLI ends the whole turn after any refused call ("Operation cancelled by user"), so a turn howlness refused ends as an error naming each refused call and why |
| Questions (choice and multi-choice cards) | ✅ CLI ≥ 1.0.115 | `elicitation/create` form → our question card; array-of-enum fields allow multiple selections, returned as schema values. A typed answer outside the choices is sent as typed, since Copilot treats choices as suggestions. On 1.0.92 the model asks in prose and the next message continues. Capability is advertised, so newer CLIs work with no code change |
| Stop | ✅ | `session/cancel`, cancelled message, edit-and-resend |
| Queued messages, send-now | ✅ | app-owned queue; send-now cancels the turn and starts the next |
| Steering | ❌ | ACP has no mid-turn injection (a second prompt replaces the turn). Enter queues on Copilot sessions, where other sessions steer (ADR-0053); the steer endpoints return 409 |
| Models, reasoning effort | ✅ | Copilot model ids + `reasoning_effort`; per-model availability read from `configOptions` |
| Context size | ✅ on eligible models / CLI versions | The composer uses the advertised `contextTier` select control through `session/set_config_option`. Per-session Default/Long survives load, does not change global defaults, and refreshes when the CLI changes its config. A shrink requiring compaction or a managed-policy restriction is reported as an error; the previous selection stays visible. The sizes (`200K`, `1M`, rounded by the CLI) exist only in the `contextTier` option names after a model is selected, so the status probe selects each model once (no prompt, nothing billed), caches the sizes per CLI version and puts them on `ModelInfo.contextSizes`. Models without a `contextTier` option stay unknown until the first `usage_update` |
| Presets | partial | model/effort defaults + `systemPromptAppend` injected into the first prompt; PI tool allowlists are not translatable to Copilot tools |
| Skills | partial | picked howlness skills are still inlined into the prompt (same mechanism as PI). Configure → Skills on the Copilot backend lists every skill the CLI knows (personal, plugin, built-in) in nested source tabs and switches them with `copilot skill enable/disable`. Howlness-shipped skills have their own always-on tab |
| Plan panel (goal/todos) | ❌ | those are PI custom tools; Copilot has its own plan tools that ACP does not surface to us |
| Sub-agent cards | ❌ | internal delegation appears as ordinary tool calls |
| Background commands (`start_command`, `read_command`, `stop_command`) and the Running tab | ✅ | over the engine's MCP endpoint (ADR-0054). `start_command` is not auto-approved: it is judged as `bash`, in the CLI's permission request or, when the CLI did not ask, where the call arrives. The end of a command reaches the agent after its turn (no steering). Commands in the CLI's own shell are not listed |
| Emoji / My Notes tool | ❌ | PI custom tools; no ACP equivalent |
| `ui_*` browser tools + inline screenshots | ✅ | Over the engine's MCP endpoint, same preset gating as PI; `ui_open` has no `cdp` attach here |
| Session, OpenSpec and coordination tools (`start_session`, `message_session`, `configure_session`, `list_sessions`, `openspec_run_stage`, `suggest_next_steps`, `publish_artifact`, …) | ✅ | served to the CLI by the engine's per-session MCP endpoint (`/mcp/:sessionId`, `copilotMcpTools` in `sessions.ts`), so a Copilot Change Master or Workspace Master can delegate. They are auto-approved, except `start_command`. `ask_user`, `task`, `wait_for_session` and the plan/notes/ui tools are not exposed. Needs a CLI that honours `mcpServers` |
| MCP servers | partial | passed in `session/new` for CLIs that support it (≥ ~1.0.120); 1.0.92 ignores them. Configure → MCP lists the CLI's own servers in nested source tabs and switches them with `copilot mcp enable/disable` (Copilot's own settings, new sessions only). Source tabs remember the selection separately for Skills and MCP. Agents have no CLI switch, so that tab keeps the howlness list. On this backend no Customize tab offers "Import from Copilot": the CLI already reads those resources, and they stay listed under their Copilot source. A workspace's Workspace settings shows that Copilot group read-only: its switch is the CLI's own and applies everywhere. Servers with more than 20 tools (and the user's own servers set to load on demand) are not loaded by the CLI: the agent reaches them through `mcp_find_tools` / `mcp_call_tool`, which the engine serves and connects itself (ADR-0061). `copilot-mcp-exposure.json` in the data folder (`{"<server>": "direct" \| "deferred"}`) overrides that per server. Built-in and OAuth HTTP servers always stay with the CLI |
| Cost | tokens + AI credits, never USD | `usage_update` gives tokens/context. ACP has no cost field, so the engine reads the CLI's own `session.usage_checkpoint` (`totalNanoAiu`, 10⁹ nano-AIU = 1 credit) from `~/.copilot/session-state/<id>/events.jsonl` and reports credits. The metrics line shows tokens/context **and** credits, never an invented dollar figure |
| Monthly quota | ✅ (best effort) | ACP carries no account data, so `copilot/quota.ts` reads the premium quota of the CLI's account from GitHub's `copilot_internal/user` (`quota_snapshots.premium_interactions`) through `gh api` on the CLI's host, so no token passes through howlness. It is cached (5 min), read again after a Copilot turn (at most every 20 s), pushed as `copilot.quota`, and shown in the top bar on every page as "Copilot N% used" with a thin bar (warning at 25% left, danger at 10% left; ADR-0055). It needs `gh` signed in to the same host; without it, an unlimited plan, or any failure, it is simply not shown |
| Resume after restart | ✅ | `session/load`; if the CLI state is gone, a new session starts and the UI timeline is unchanged |

These are reported to the UI as backend **capabilities**, so nothing lies: the cost line, plan panel and
steer affordances are hidden or annotated from data, not from hard-coded backend checks.

## 4. Data model changes

`packages/protocol` (additive):

```ts
export type BackendId = 'openrouter' | 'copilot';

export interface CopilotSettings { path?: string | null; }
export interface CopilotStatus {
  installed: boolean; path: string | null; version: string | null;
  signedIn: boolean; account: string | null; host: string | null;
  questions: boolean;      // CLI new enough for ACP elicitation (>= 1.0.115)
  error: string | null;
}
export interface BackendCapabilities {
  steering: boolean; questions: boolean; plan: boolean; subagents: boolean;
  skills: boolean; approvals: boolean; modelSwitch: boolean; costUnit: 'usd' | 'credits';
}
// Settings: backend: BackendId; copilot?: CopilotSettings
// SessionSummary: backend?: BackendId
// AppState: backend?: BackendId; copilot?: CopilotStatus | null
// ChatPayload: capabilities?: BackendCapabilities
// ModelInfo: copilotUsage?: string | null; priceCategory?: string | null
```

`SessionRecord` (engine, persisted in `sessions/index.json`): `backend?: BackendId`,
`copilotSessionId?: string | null`, `copilotGreeted?: boolean`. Old records default to `openrouter`.

## 5. Engine changes

### 5.1 New `apps/engine/src/copilot/`

- `acp.ts` — spawn `copilot --acp --stdio`, NDJSON JSON-RPC client: pending-id map, notification and
  server-request dispatch, stderr tail for error messages, kill on dispose. No npm dependency.
- `host.ts` — binary resolution (`settings.copilot.path` → `HOWLNESS_COPILOT_PATH` → common install
  locations → `copilot` on PATH), version, account from `~/.copilot/config.json`, status probe
  (initialize + throwaway session), model catalog cache, shared server lifecycle, session registry,
  request routing (`session/request_permission`, `elicitation/create`), crash handling.
- `session.ts` — one Copilot conversation: `new` or `load`, replay suppression, prompt with text/image
  blocks, cancel, model/effort setters, ACP update → normalized event mapping (text, thinking, tool
  lifecycle, usage, context), permission routing, elicitation → question bridge.
- `policy.ts` — ACP tool kinds → our policy vocabulary (`execute`→bash, `edit`→edit, …) and the
  `classify`/`notesWriteDenial` decision, reused from the engine's permission policy (moved out of
  `pi/permissions.ts` into a backend-neutral `apps/engine/src/policy.ts`).
- `types.ts` — normalized `CopilotEvent` union and capability constants.

### 5.2 `sessions.ts`

- `LiveSession` becomes a small union: PI sessions keep `session: AgentSession`, Copilot sessions add
  `copilot: CopilotSession`; `#open`/`#ensureLive` branch on `record.backend`.
- `#promptNow`/`abort`/`configure`/`remove`/`dispose` branch; the shared prelude (run id, state,
  `run.start`, `run.end`, usage accounting, timeline) stays one implementation.
- `#onCopilotEvent` maps text/tool/usage/context into the same timeline + events as `#onEvent`.
- First Copilot prompt carries `preset.systemPromptAppend` (once, persisted via `copilotGreeted`).
- `steer` throws 409 for Copilot sessions; queue/abort/retry keep working.
- `chat()` returns `capabilities`; `summary()` returns `backend`.

### 5.3 `main.ts` / `config.ts`

- `CopilotHost` constructed once, `GET /api/copilot/status` (probe + refresh), `/api/models` and
  `AppState.models` are backend-aware, `POST /api/settings` re-probes when the backend/path changes.
- `DEFAULT_SETTINGS.backend = 'openrouter'`; settings merge keeps old files valid.
- Graceful shutdown closes all active ACP servers.

### 5.4 Tests

- Unit: ACP NDJSON framing/error handling, update→event mapping (text/thinking/tool/diff/usage),
  permission policy mapping (allow/deny/ask), model/capability mapping, version → questions capability.
- Integration: a deterministic fake ACP server (`test/helpers/fake-copilot-acp.mjs`) spawned through
  `HOWLNESS_COPILOT_ACP_ENTRY`; the real engine switches backend in Settings, creates a session, streams
  text, runs a gated tool with an approval card (allow + deny), shows a question from elicitation and
  answers it, stops a turn, switches model/effort, and still serves an OpenRouter/mock session in the
  same process. This keeps `npm run verify` offline and fast.

## 6. UI changes

- Settings → **Backend**: radio OpenRouter / GitHub Copilot CLI, Copilot status (installed version,
  signed-in account/host, structured-question support), **Check again**, optional CLI path field. The
  OpenRouter section stays; it is what OpenRouter sessions use.
- Top bar readiness chip becomes backend-aware (OpenRouter key vs Copilot CLI status).
- Model/effort pickers are data-driven: the engine serves Copilot models when that backend is selected;
  `pricing: null` already hides the per-token price line.
- Chat metrics: for `costUnit: 'credits'` the line shows tokens/context **and** AI credits, never USD;
  scope totals and About spend only show dollars that actually exist (Copilot sessions have none).
- OpenSpec change progress adds the credits of every Copilot run in the change and labels the total as
  credits; OpenRouter runs still contribute USD.
- New-session draft model starts empty for Copilot so the engine resolves its default model.

## 7. Risks and limits

- **ACP is public preview.** Pinned behaviour is covered by tests and the adapter; a CLI update can change
  it. The probe catches the obvious breakage (session creation) and the error banner names the CLI version.
- **Questions on old CLIs.** Structured questions need ≥ 1.0.115. On 1.0.92 the agent asks in prose; this
  is visible in the status card and documented. The elicitation code path is already implemented, so the
  feature appears when the CLI updates.
- **Credits come from the CLI's event log, not ACP.** `~/.copilot/session-state/<id>/events.jsonl` is a
  private CLI format: the engine reads the last `session.usage_checkpoint` and treats a missing log as
  "unknown" rather than zero. A CLI change to that file shows no credits (a visible gap, not a wrong number),
  and we never convert credits to dollars.
- **`COPILOT_HOME` overrides the folder** the CLI and the engine both use; if the CLI runs with one home and
  the engine starts without it, credits read as unknown.
- **Copilot sessions are stored by the Copilot CLI** (`~/.copilot/session-state`); deleting a howlness
  session does not delete the CLI's copy. The howlness timeline remains our source of truth for the chat.
- **No mid-turn steering, plan panel, sub-agent cards, or harness tools** for Copilot sessions; the
  capabilities field makes that visible instead of silently empty.
- **Enterprise policy still applies**: we run the real CLI, so managed permission/sandbox/model policy
  is enforced by it; we never pass `--allow-all` unless the user's own policy asks for it.
- **Secret masking is partial for Copilot's own tools** ([ADR-0081](adr/0081-mask-high-confidence-credentials-at-boundaries.md)).
  The CLI's native tools (shell, file read, fetch) deliver their output to Copilot before howlness receives
  `tool_call_update`, so howlness can mask it only on the way out (UI, timeline, logs), not before the model.
  Howlness's own MCP tools (`howlness-*`, `mcp_call_tool`) are masked before the answer leaves the engine. The native
  tools stay enabled; for sensitive work prefer howlness's tools, an authenticated MCP server, or a named secret in
  `$NAME`.
