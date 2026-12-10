# Copilot backend on `@github/copilot-sdk` — spike results

Question: can `apps/engine/src/copilot/` move from a hand-written ACP client (spawning
`copilot --acp --stdio`) to `@github/copilot-sdk` **without losing features**?

Short answer: **yes on features, no on the "use the user's own CLI" property.** The blocking
approval cards and question cards — the thing I expected to lose — work fine on the SDK. What
the SDK costs instead is the ability to run whatever `copilot` the user already has, because the
SDK pins a wire protocol version and ships its own 424 MB CLI.

Spike version: `@github/copilot-sdk@1.0.34` (latest on npm). User CLI: `GitHub Copilot CLI
1.0.124-3` (winget). Probes ran on Node 26.13.0; SDK requires `^20.19 || >=22.12`.

## Verdict

**Conditional go — do not migrate yet.** The migration is real and removes ~1,600 lines of wire
code, but it is blocked by one thing the ACP backend gets for free:

```
[FAIL] probe5 SDK protocol version mismatch: SDK supports versions 3-3,
       but server reports version 4. Please update your SDK or server to ensure compatibility.
```

That is SDK 1.0.34 (protocol 3) refusing to talk to the user's installed CLI 1.0.124-3
(protocol 4). `COPILOT_CLI_PATH` and `RuntimeConnection.forStdio({ path })` exist and are
documented as the way to use a custom install — they cannot bridge a protocol gap. So adopting
the SDK today means shipping and pinning the SDK's bundled CLI (`1.0.112`, 424 MB) instead of
using the user's. That is a product decision, not a technical one.

Migrate when either: (a) the app is willing to ship its own Copilot CLI, or (b) a published SDK
speaks the protocol of the CLI people actually have. Until then `docs/COPILOT-BACKEND.md` stands.

## What was proven, and how

Each row is a live probe against the real CLI through the SDK. Scripts were scratch files
(`.tmp-spike/probe*.mjs`); the raw output is summarised here, not committed.

| # | Assumption | Result | Evidence |
|---|---|---|---|
| 1 | Client starts and stops cleanly over stdio | **Proven** | `client.start()` 141–200 ms, `stop()` returns; `getStatus()` → `{version:"1.0.112", protocolVersion:3}` |
| 2 | Auth and enterprise host come through untouched | **Proven** | `getAuthStatus()` → `{isAuthenticated:true, authType:"env", host:"https://bmw.ghe.com", statusMessage:"Diogo-Jesus (via GH_TOKEN)", login:"Diogo-Jesus"}` |
| 3 | Model list with effort/billing capability | **Proven** | `listModels()` → 18 models (`auto`, `claude-sonnet-5.5`, `claude-opus-5.5`, `claude-haiku-5.5`, `gpt-6.1-sol`…), each with `capabilities.supports.reasoningEffort` and `billing.discountPercent`. Replaces parsing `configOptions._meta` |
| 4 | Streaming text turn | **Proven** | `sendAndWait()` → `SPIKE-OK` in 1,451 ms; `assistant.message_delta` / `assistant.message` / `assistant.turn_start`/`turn_end` events |
| 5 | **Approval cards still block a turn** | **Proven** | `permissionMode:'manual'` + `onPermissionRequest` fires *before* a builtin `powershell` call; `session.permissionModeResult` → `{success:true, mode:"manual"}`. This was the assumed casualty and it is not one |
| 6 | Approval outcomes are richer than ACP's | **Proven** | Result kinds include `approved`, `approve-for-session`, `approve-for-location`, `denied-interactively-by-user`, `denied-by-rules`, `user-not-available`; `managedApprovalRequired` forbids host auto-approval and `approveAll` throws when managed settings demand a human |
| 7 | Policy can be enforced *before* the card | **Proven** | `hooks.onPreToolUse` receives `{sessionId, toolCallId, toolName:"powershell", toolArgs:{command,description}}`; returning `{permissionDecision:'deny', permissionDecisionReason:'…'}` blocked the command (side-effect file never appeared, reason surfaced). Also accepts `'allow'`, `'ask'`, `modifiedArgs`, `additionalContext`, `suppressOutput` |
| 8 | **Question cards work** | **Proven, both variants** | `askUserVariant:'legacy'` + `onUserInputRequest` → `{question, choices, allowFreeform, requestId}`; model then answered "You prefer **blue**." `askUserVariant:'elicitation'` + `onElicitationRequest` → `{message, requestedSchema}` via `elicitation.requested` |
| 9 | Stop | **Proven** | `session.abort()` cancelled in ~1.5 s with `abort` + `agent.interrupted` |
| 10 | **Steering (mid-turn injection)** | **Proven** | Second `send({prompt, mode:'immediate'})` mid-turn accepted, produced a second `user.message`, model answered `STEERED`. ACP has no equivalent — `docs/COPILOT-BACKEND.md` lists this as ❌ |
| 11 | Resume after a full client restart | **Proven** | `client.stop()` → new `CopilotClient` → `resumeSession(id, {model, workingDirectory, onPermissionRequest})` restored history and replied `RESUMED-OK` |
| 12 | **Credits without reading the CLI's private log** | **Proven** | `session.usage_checkpoint` event carries `data.totalNanoAiu` (observed `214,711,500` = 0.21 credits) + `totalPremiumRequests` + `modelCacheState`. `apps/engine/src/copilot/credits.ts` currently scrapes `~/.copilot/session-state/<id>/events.jsonl` for exactly this number |
| 13 | Tokens and context window | **Proven** | `session.usage_info` → `{tokenLimit:872000, currentTokens:30287, messagesLength:4, systemTokens:16089, conversationTokens:155, toolDefinitionsTokens:14043, isInitial:true}`; `assistant.usage` → `{inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens, duration, timeToFirstTokenMs}` |
| 14 | System-prompt append (howlness presets/skills) | **Proven** | `systemMessage:{mode:'append', content:'Always end replies with the token HOWL-APPENDED.'}` → reply was `PING\n\nHOWL-APPENDED`. `replace` and `customize` (per-section via `SYSTEM_MESSAGE_SECTIONS`) also exist |
| 15 | Custom tools (the seam for howlness's own tools) | **Proven** | `defineTool('howlness_echo', {parameters, handler})` → `external_tool.requested` / `external_tool.completed` + a `permission.requested` of kind `custom-tool` |
| 16 | Images / attachments | **Proven by type** | `MessageOptions.attachments` accepts `{type:'blob', data, mimeType, displayName}` plus `file`, `directory`, `selection`. Covers the ACP backend's `{type:'image', data, mimeType}` prompt block |
| 17 | Several sessions on one client | **Proven** | Two sessions created in parallel, concurrent `sendAndWait` finished in 2,419 ms returning `ALPHA` and `BETA` with no event crossover. `listSessions()` returned 1,317 historical sessions |
| 18 | In-process (FFI) transport | **Proven to start, not recommended** | `RuntimeConnection.forInProcess()` starts in 0.4 s and does everything above, but pulls `koffi` (native FFI) and the docs mark it experimental with `env`/`workingDirectory` unsupported |
| 19 | Plan panel and sub-agent cards | **Type-level only — not exercised** | `session.plan_changed` (with `PlanChangedData.operation`), `session.todos_changed` (signal-only; docs say to call `session.plan.readSqlTodosWithDependencies()`), `subagent.started/completed/failed/selected/deselected`, `skill.invoked`, `exit_plan_mode.requested`. The probe model never wrote a plan or delegated, so no event was observed |
| 20 | MCP servers | **Type-level only — not exercised** | `SessionConfig.mcpServers` exists and is typed; the machine's user settings disable most MCP servers, so no server was actually passed |

## What the API actually looks like (as probed)

```ts
import { CopilotClient, RuntimeConnection, defineTool } from '@github/copilot-sdk';

const client = new CopilotClient({
  mode: 'coding-agent',
  connection: RuntimeConnection.forStdio({ path }), // or forTcp / forUri / forInProcess
  configDirectory,                                 // isolate user settings, e.g. permission mode
  env, telemetry,
});
await client.start();
const status = await client.getStatus();       // { version, protocolVersion, hostDiagnostics }
const auth   = await client.getAuthStatus();   // { isAuthenticated, authType, host, login }
const models = await client.listModels();      // capabilities.supports.reasoningEffort, billing

const session = await client.createSession({
  model, reasoningEffort, streaming: true, workingDirectory,
  systemMessage: { mode: 'append', content },
  tools: [defineTool('howlness_echo', { parameters, handler })],
  permissionMode: 'manual',                    // 'manual' | 'assisted' | 'allow-all'
  askUserVariant: 'elicitation',               // or 'legacy'
  hooks: { onPreToolUse: async (input) => ({ permissionDecision: 'deny', permissionDecisionReason }) },
  onPermissionRequest: async (req) => ({ kind: 'approve-for-session' }),
  onElicitationRequest: async (req) => ({ action: 'accept', content }),
  onUserInputRequest: async (req) => ({ answer }),
  mcpServers, customAgents, commands, canvases, sessionLimits, sandboxConfig,
});

session.on((event) => { /* untyped single handler: filter on event.type yourself */ });
await session.send({ prompt, attachments, mode: 'immediate' });  // immediate = steering
await session.sendAndWait({ prompt }, 120_000);
await session.abort();
const resumed = await client.resumeSession(id, { model, workingDirectory, onPermissionRequest });
```

`CopilotSession` also exposes `getEvents()`, `getRawEvents()`, `setModel`, `setTools`, `ui`
(elicitation/confirm/select/input), `capabilities`, `permissionModeResult`, `disconnect()`.

Permission **request** kinds to map onto `apps/engine/src/policy.ts`: `shell`, `write`, `read`,
`path`, `mcp`, `url`, `memory`, `custom-tool`, `hook`. That mapping is smaller than the ACP
`session/request_permission` mapping, because the SDK has already normalised the tool.

## Feature mapping against `docs/COPILOT-BACKEND.md` §3

| howlness feature | Today (ACP) | On the SDK | Change |
|---|---|---|---|
| Streaming text, thinking | ✅ | ✅ `assistant.message_delta`, `assistant.reasoning_delta` | same |
| Tool cards (title/args/status/result/diff) | ✅ | ✅ `tool.execution_start` / `_complete`; `detailedContent` preserves diffs, `fileEdits[]` (experimental) gives paths | same, arguably better |
| Approval cards (once/session/always/deny) | ✅ | ✅ `permissionMode:'manual'` + `onPermissionRequest`; `approve-for-session` / `approve-for-location` map onto our modes 1:1 | **same — the assumed loss is not real** |
| Questions (choice cards) | ✅ (CLI ≥ 1.0.115) | ✅ both `elicitation` and `legacy` variants | same, no version gate needed |
| Stop | ✅ | ✅ `abort()` | same |
| Queued messages, send-now | ✅ app-owned | ✅ app-owned; `pending_messages.modified` event exists | same |
| **Steering** | ❌ | ✅ `mode:'immediate'` | **gained** |
| Models, reasoning effort | ✅ from `configOptions` | ✅ `listModels()` + per-session `reasoningEffort` | same, cleaner source |
| Presets | partial (prompt append) | ✅ `systemMessage:{mode:'append'|'replace'|'customize'}` | **improved** |
| Skills | partial (inlined into prompt) | partial — `includedBuiltinSkills`/`excludedBuiltinAgents` + `skill.invoked`; howlness skills still inlined | same |
| Plan panel (goal/todos) | ❌ | likely ✅ — `session.plan_changed` / `session.todos_changed` (not exercised) | **probably gained** |
| Sub-agent cards | ❌ | likely ✅ — `subagent.*` events (not exercised) | **probably gained** |
| PI-only tools (emoji, next steps, My Notes, `ui_*`) | ❌ | ❌ for free, but `defineTool` makes exposing them a small job | **now possible** |
| MCP servers | partial (CLI ≥ ~1.0.120) | ✅ `mcpServers` on the session (not exercised) | same |
| Cost | tokens + credits, scraped from `events.jsonl` | ✅ tokens + credits from `usage_info` / `usage_checkpoint` | **improved, drops a private-file dependency** |
| Resume after restart | ✅ `session/load` | ✅ `resumeSession` across a full client restart | same |
| **Uses the user's installed CLI** | ✅ any version, any policy | ❌ **blocked** — SDK 1.0.34 speaks protocol 3, user CLI 1.0.124-3 speaks protocol 4 | **lost** |

## Costs

- **Bundled runtime.** The SDK downloads its own CLI into
  `%LOCALAPPDATA%\copilot-sdk\cli\<version>\`: 424.2 MB for 1.0.124-3, and this machine already
  holds 1.0.115-7 (616.0 MB) and 1.0.119-3 (407.5 MB) — **1.45 GB** for three versions, never
  pruned. The optional npm package `@github/copilot-sdk-win32-x64` is 201.6 MB. For an Electron
  app that is an installer-size decision, and it duplicates a CLI the user may already have.
- **Version drift.** Today howlness tracks whatever `copilot` the user installed, including
  enterprise policy and data-residency hosts. On the SDK, the CLI is whatever the SDK pins. The
  protocol-mismatch error above is exactly that drift, arriving on day one.
- **New native dependency.** `koffi` (FFI) plus `zod@4`, `lossless-json`, `vscode-jsonrpc`. The
  repo currently has no native module in the engine.
- **Test seam rewrite.** `apps/engine/test/helpers/fake-copilot-acp.mjs` is a deterministic fake
  ACP server selected by `HOWLNESS_COPILOT_ACP_ENTRY`. It has no SDK equivalent; the replacement
  is a fake `CopilotClient`, which is arguably easier but is a rewrite of `copilot.test.ts` and
  the integration test's Copilot path.
- **Ergonomics regression.** `session.on(handler)` is a single untyped signature — there is no
  `on('assistant.message', …)`. The ACP client dispatches per JSON-RPC method, so the SDK version
  needs one switch on `event.type` instead.
- **Effort.** `acp.ts` (247 lines) disappears; `session.ts` (408), `host.ts` (454), `types.ts`
  (330), `credits.ts` (91) are rewritten or reduced. Roughly 1,600 lines touched plus the test
  seam and the installer work — a few focused days, not a week.

## Deviations from the plan

- The plan said "probe the live SDK against the installed `copilot` CLI (1.0.124)". The SDK
  refuses that CLI on protocol grounds, so every behavioural probe ran against the SDK's own
  bundled 1.0.112 instead. That is not a workaround — it is the finding.
- `permissionMode:'interactive'` does not exist (valid: `manual`, `assisted`, `allow-all`), and
  `onPreToolUse` takes `permissionDecision`, not `decision`. Both cost one failed run each.
- Permission prompts only appear when the resolved user settings do not already say
  `defaultPermissionMode: "allow-all"` — this machine does, so the probes used an isolated
  `configDirectory`. The same trap will hit any migration: the SDK honours user settings, so
  howlness must set `permissionMode` per session rather than trust the machine.
- Not exercised: plan/todos events, sub-agent events, MCP servers. Marked accordingly above
  rather than claimed.

## Recommendation

Keep ACP as the default. Track the SDK, and revisit when a published SDK version speaks the
protocol of the CLI users actually run — at that point the migration is a clear win: it deletes
the hand-written wire code, and it *adds* steering, plan and sub-agent events, and credits
straight from the event stream.

If shipping a bundled Copilot CLI is acceptable in exchange for those gains, do it then, as a
deliberate decision with the 424 MB and the version pinning written down — not as a side effect
of dropping a dependency.
