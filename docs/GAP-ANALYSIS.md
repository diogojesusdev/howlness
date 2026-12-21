# Copilot CLI → PI: feature gap analysis

Companion to [PLAN.md](PLAN.md). Question answered here: **the current Harness tab runs on the GitHub Copilot CLI; what exactly does it rely on, what does PI give us, and what must we build to reach the same level?**

Sources: `legacy-workstation` at `dca8149` (Harness tab, `src/copilot/*`, `src/harness*.js`, `public/js/components/HarnessTab.js` + `workspace/*`); PI `main` @ v1.8.0 (`docs/sdk.md`, `providers.md`, `models.md`, `extensions.md`, `rpc.md`, `json.md`, `session-format.md`, package exports); GitHub Copilot CLI docs + ACP reference.

---

## 1. Verdict

PI is a **superset at the engine level** and a **subset at the product level**.

- Engine primitives the Harness tab needs — sessions, streaming, tool calls, cancellation, compaction, instructions, skills, custom tools, providers, usage — **all exist in PI**, several of them better (steering, fork, blocking questions, in-process events, server-side cost).
- Seven things the current app gets "for free" from Copilot **do not exist in PI** and must be built by us: permissions/approvals, sub-agents, agent presets, context tiers, GitHub tooling, the credits/limits surface, and document ingestion.
- Everything else the Harness tab offers (scopes, worktrees, source control, run/stop, notifications, PR reviews, questions UI) is **app-level and engine-independent** — it can be ported almost verbatim.

Parity is therefore a **product build**, not an engine rewrite. The plan's M1–M5 are the product build; M0 is where each PI assumption below gets proven.

---

## 2. Gap matrix

| # | Capability (as used today) | Copilot CLI mechanism | PI equivalent | Verdict | Mitigation |
|---|---|---|---|---|---|
| 1 | One run per turn, prompt on argv | `copilot -p … --output-format json --stream on` | SDK `session.prompt()` + `subscribe()` | **No gap** (better) | Normalise `AgentSessionEvent` |
| 2 | App-chosen session ids, resume by re-running the id | `--session-id`, `-n`, `-C` | `SessionManager` (file/in-memory), `setSessionName`, `AgentSessionRuntime.switchSession` | **No gap** | Own index; PI file is the transcript source of truth |
| 3 | Fork / clone a conversation | not supported | `AgentSessionRuntime.fork()` / `importFromJsonl()` | **Win** | New UI affordance |
| 4 | Streaming text, thinking, tool calls | `assistant.message_delta`, `tool.execution_start/complete` | `message_update` (`text_delta`, `thinking_delta`, `toolcall_*`), `tool_execution_start/update/end` | **No gap**, different field names | Adapter mapping + conformance test |
| 5 | Model list, per-model reasoning efforts | ACP probe (`session/config_options` ids `model`, `reasoning_effort`, `contextTier`), `_meta.copilotUsage` | `ModelRegistry`/`ModelRuntime`, `thinkingLevel`, catalog prices | **Partial** — no context tier | Map "context" to compaction threshold + visible budget |
| 6 | Agent presets (`--agent`, `.agent.md`, plugin agents) | Copilot custom agents + `--plugin-dir` | **none** (PI has no agent files) | **GAP 3** | Our presets: model + thinking + system prompt append + tool allowlist + skills; port `code-reviewer`/`developer` prompts |
| 7 | Skills (bundled + project, picked per run) | `copilot skill list`, plugin skills, user skills | native `SKILL.md` discovery, `/skill:name`, `--skill` | **Small gap** | Resource loader + prompt expansion for per-message selection; picker reads PI's skill list |
| 8 | MCP servers (ask server, Kubernetes, Figma) | `--additional-mcp-config` + `--allow-tool <server>` | built-in MCP extension, `registerMcpServer`, `mcp.json` (not auto-loaded in SDK) | **Gap in wiring, not capability** | Opt in per session; MCP calls rendered in tool cards |
| 9 | Tool permissions (`--allow-all-tools`, `--deny-tool`, approval hook) | flags + `permissionRequest` hook + ACP `session/request_permission` | **none** — "no built-in permission system" | **GAP 1 (largest)** | `tool_call` gate + policy + approval cards; deny secrets/`.git`/force-push; fail closed |
| 10 | Questions from the agent (`ask_user`) | custom MCP server; turn ends; answer is the next message | custom blocking tool + `pi.appendEntry` | **No gap** (better) | The turn waits for the answer (or a stop) inside the turn; no timeout that lets the agent guess |
| 11 | Next steps, session links, decisions, corrections | MCP tools detected in tool events | custom tools | **No gap** | Same tools, typed |
| 12 | Sub-agents (cards, metrics, delegation) | `task` tool + `subagent.*` events, `--fleet` | **none** ("skips sub-agents by design") | **GAP 2** | `task` tool spawning child `AgentSession`s: separate context, read-only option, caps, usage roll-up |
| 13 | Workspace Master (start/message/rename/archive sessions) | MCP tools + digest + run queue | custom tools + `context` hook | **No gap** | Same design, in-process |
| 14 | Compaction | automatic ≈95% + `/compact` | automatic threshold + `/compact` + `session_before_compact` custom summary | **No gap** (configurable) | Expose threshold per preset; notify on compaction |
| 15 | Steering a busy session | refused (composer disabled, 409) | `steer()` / `followUp()` | **Win** | Queue UI, "sent to the running turn" marker |
| 16 | Project instructions (`AGENTS.md`) | combined instruction files | `AGENTS.md`/`CLAUDE.md` discovery, `resources_discover` | **No gap** | Custom resource loader policy |
| 17 | Transcript for the UI | app reads `~/.copilot/session-state/<id>/events.jsonl` | PI JSONL session tree (`SessionManager`) | **No gap** | Read through the adapter; cache parsed timeline |
| 18 | Auth | GitHub device flow → OS keychain → `COPILOT_GITHUB_TOKEN` | provider API key (`OPENROUTER_API_KEY`), `auth.json`, `/login` | **Simpler** | Keychain → env at spawn; "test connection" |
| 19 | Hiding app sessions from the CLI | separate `COPILOT_HOME` | not applicable (app owns its data dir) | **Dropped** | — |
| 20 | AI credits / quota | `totalNanoAiu` (read from the CLI's usage checkpoints), `premiumRequests`, Copilot plan | usage `cost.*` (USD, catalog), OpenRouter `/credits`, credits per Copilot session | **Unit change** | USD ledger for OpenRouter, credits for Copilot; context/token line; quota surface still open |
| 21 | GitHub (repos, PRs, checks, comments) | built-in GitHub MCP + `gh` + token | generic tools; no built-in GitHub | **GAP 4** | `gh` CLI + REST behind our own tools/prompts; MCP optional later |
| 22 | Run/Stop a project | app-level (`run.json`, detached process) | app-level | **No gap** | Port design |
| 23 | Worktrees, clones, push guard | app-level (git + `pre-push` hook) | app-level | **No gap** | Port design |
| 24 | Notifications, presence, tray | app-level | app-level (Tauri plugins) | **No gap** | Build once in M3 |
| 25 | Artifacts/file editing | app-level | app-level | **No gap** | M5 |
| 26 | PR Reviews (sessions, findings, posting) | Copilot sessions + `gh` | PI sessions + `gh` | **No engine gap** | M5, read-only policy |
| 27 | Tool search / deferred tools | Copilot built-in | `tool_search` extension (not auto-loaded in SDK) | **Wiring** | Enable when the tool set grows |
| 28 | Plan mode | `--plan`, `/plan` | **none** | **Not needed** (harness never uses it) | Preset later if wanted |
| 29 | Kubernetes MCP + deny list | auto-installed server | MCP extension | **Wiring** | Optional, post-1.0 |
| 30 | Jira / Figma chips, screenshots | MCP + links | n/a | **Excluded by D7** | Generic link rendering only |
| 31 | Attachments: images, documents, text | `--attachment` (PDF, Word, Excel, PowerPoint, images) | image content blocks + text blocks; `inputLimits.images.resize`; **no document ingestion** | **Small gap** | Engine extractor: PDF→text, docx→Markdown, xlsx→tables, pptx→text (pure JS), then send as text + keep the file path for the agent (M3) |

**Real gaps: 7** (#9 permissions, #12 sub-agents, #6 presets, #5 context tier, #21 GitHub tooling, #20 cost unit, #31 document ingestion). Everything else is mapping, wiring, or already app-level.

---

## 3. The seven gaps, in detail

### GAP 1 — Permissions and approvals (largest)

**Today**: Harness sessions run with `--allow-all-tools` hardcoded (`core.js` sets `permissions:'tools'`), Copilot's own prompts are off (`--no-ask-user`), and deny rules only come from automations/Kubernetes. There is no UI to approve a tool call.

**PI**: explicitly none — "Pi does not include a built-in permission system"; project trust gates *resource loading*, not tool actions. The extension event `tool_call` can return `{ block: true, reason }` or await `ctx.ui.confirm(...)`.

**Build**: a permissions feature.
- Classify calls: `read`/`grep`/`find`/`ls` (safe), `edit`/`write` (mutating), `bash`/`powershell` (shell — parse for `git push`, `rm`, `sudo`, network, package installs), MCP tools (per-server policy), our own tools.
- Policies: `allow-all` · `safe-only` (reads + edits, ask for shell) · `ask` · `deny-list`. Default: `safe-only` with deny rules for secrets, `.git/config`, force-push, default-branch push.
- Approval UI: allow once / allow for this session / always for this tool / deny with a reason shown to the model.
- Persist answers as session entries (`pi.appendEntry`) so a resume keeps the policy.
- Fail closed: timeout or disconnected UI ⇒ deny.

**Effort**: M3, ~4–5 days including UI and tests.

### GAP 2 — Sub-agents

**Today**: Copilot's `task` tool plus `subagent.*` events; the app renders one card per sub-agent with live tool, elapsed, tokens, tool-call count, task text and result (`src/copilot/subagents.js`, `ChatView.js:81-112`).

**PI**: not shipped by design; `pi.appendUsage({kind:'subagent'})` exists precisely so a host can account for them.

**Build**: a `task` custom tool in the engine that
- creates a child session (`SessionManager.inMemory()` or a child file) with its own context, preset, and tool allowlist (read-only variant for explorers/reviewers);
- streams child events into the parent's card stream;
- returns the child's last assistant text as the tool result;
- enforces max concurrency and depth, a token/time budget, and abort propagation (parent stop kills children);
- records usage in the ledger.

The child session must **not** get the ask_user tool by default (matches Copilot, avoids nested questions), but may ask if configured.

**Effort**: M4, ~1 week.

### GAP 3 — Agent presets

**Today**: `.agent.md` files (bundled plugin + user + repo), `--agent`, pickers; the "un-pick an agent" hack exists because the CLI keeps a session's agent.

**PI**: nothing similar. It has system prompts (`--system-prompt`, `.pi/SYSTEM.md`), tool selection, and thinking level — the building blocks.

**Build**: presets as first-class app data:
```
{ id, name, description, model?, thinking?, systemPromptAppend, tools: {allow[]|exclude[]},
  skills[], subagent?: {preset, readOnly}, approvalPolicy, ui: {icon, color} }
```
Applied at session creation (and on model/thinking change mid-session). Ships with `default`, `code-reviewer`, `developer`, `Workspace Master` (hidden). The editor is a form + raw JSON tab. Optional later: import `.agent.md` files for compatibility.

**Bonus**: because presets are ours, "un-picking" needs no sentinel hack.

**Effort**: M1 for the model + `default`/`developer`/`code-reviewer`, ~2 days; editor ~2 days.

### GAP 4 — GitHub tooling

**Today**: Copilot ships a built-in GitHub MCP server; the app also uses `gh` with multiple hosts, `GH_HOST`, PR status, checks, comments, replies, resolves.

**PI**: no GitHub awareness. `gh`/REST behind a custom tool is the pattern.

**Build**:
- `gh` wrapper module (host-aware, never echoes tokens), used by source control and PR reviews.
- Optional `github` custom tools for the agent (`pr_view`, `pr_comments`, `checks`, `repo_search`) so it does not have to shell out blindly — or simply prompt it to use `gh`, as the current app already does.
- Host discovery from `gh auth status`; explicit hosts in settings.

**Effort**: part of M2 (~2 days) + M5 for review comment posting (~3 days).

### GAP 5 — Context tiers

**Today**: `--context default|long_context`, per model, discovered over ACP.

**PI**: model catalog has `contextWindow`/`maxTokens` and compaction settings, but no "tier" switch.

**Build**: a session-level "context budget" control that sets the compaction threshold (e.g. conservative 70% vs long 90% of the window) and shows the effective window in the metrics line. Functionally equivalent for the user: long chats either compact early or use the full window.

**Effort**: M1, ~1 day. **Caveat**: not a true long-context tier; if the model has separate long-context pricing, the catalog price is what we use.

### GAP 6 — Cost unit and quota

**Today**: AI credits (`totalNanoAiu`), premium requests, Copilot plan quotas; the UI says "✦ N credits".

**PI**: `usage.cost` in USD from the model catalog; no quota concept.

**Copilot backend (done)**: ACP carries no cost field, so the engine reads the CLI's own
`session.usage_checkpoint` events (`totalNanoAiu`, 10⁹ = 1 credit) and shows real AI credits per session plus a
credit total per OpenSpec change. Still missing: premium-request counts and Copilot plan quotas.

**Build**: USD ledger + OpenRouter credits endpoint for the account balance; per-session/per-scope spend; optional caps. The UI wording changes from credits to dollars, which is a **product improvement**, not a regression.

**Effort**: M1, ~2 days (ledger + line + settings view).

---

### GAP 7 — Document ingestion (small)

**Today**: `--attachment` accepts images and documents (PDF/Word/Excel/PowerPoint/RTF/ODT), 25 MB, 10 per message; the CLI makes them readable to the model.

**PI**: image content blocks are first-class (with resize limits); documents are not ingested — an OpenRouter model sees only what we send as text.

**Build**: engine-side extractor (Pure JS: `pdfjs-dist`, `mammoth`, `xlsx`, `jszip`+XML for pptx) producing text/Markdown with page/row caps, sent as text blocks next to the file path so the agent can also open the original. Images keep PI's resize defaults from the model catalog.

**Effort**: M3, ~3 days including fixtures for each format.

---

## 4. Where PI is better (sell these, they are free wins)

1. **Steering** — send "focus on X" while the turn runs (`steer()`), instead of refusing with 409.
2. **Fork** — branch a conversation from any point; resume without re-running.
3. **Blocking questions** — `ask_user` can await inside the turn, so the transcript stays linear and questions are not "next message" hacks.
4. **Real approvals** — Copilot's harness has none today; PI forces us to build them, and they end up better than flags.
5. **USD cost** — real money instead of opaque credits.
6. **Provider optionality** — ~35 providers already; OpenRouter-only is a config line, not a rewrite.
7. **In-process events** — no per-turn process spawn, no JSONL parsing races, no 4.9 MB CLI startup per turn.
8. **Session branching + export** — PI's JSONL tree gives us fork/export cheaply.

---

## 5. PI adoption constraints to respect

| Constraint | Consequence |
|---|---|
| **Breaking changes in minor versions** (1.x, e.g. v1.8.0 renamed APIs) | Pin exact; adapter-only imports; conformance tests; monthly bump budget; local-package patch path |
| **No permission system / runs with user permissions** | Our gate is advisory; document; default-deny dangerous patterns; explicit project-extension trust |
| **SDK does not auto-load built-in extensions** (codemode, tool_search, MCP) | Opt in explicitly; `session.bindExtensions()` after adding MCP |
| **Node ≥ 22.19, ESM only** | **Node is a prerequisite on the machine (D9)**: preflight resolves it outside `PATH` (GUI apps miss it), checks the version, and shows a setup screen; no CJS assumptions |
| **Model registry refresh can block** with many providers/models | Restrict runtime to OpenRouter models |
| **Session disposal with shared `ModelRuntime`** has known stale-context reports | One runtime per engine; dispose ordering test in M0 |
| **Compaction can re-send a cold prompt** (cache miss cost) | Show compactions; keep thresholds sane; warn on long chats |
| **Session format v3 is a tree, `SessionManager` authoritative** | Never mutate `state.messages`; read/convert via manager |
| **Sub-agents/judges are ours** | Budgets, depth caps, read-only presets |
| **MCP exposure modes** (`direct`/`deferred`/`codemode`) | Choose `direct` for our ~10 tools; `deferred`+tool_search only if the set grows |

---

## 6. What ports from legacy-workstation vs what is rewritten

**Ports almost as-is (engine-independent, already proven):**
- Scope registry + ids (`src/harness.js`), Scratch folder, ordering/search/rename.
- App clone strategy + `pre-push` guard (`src/pbiRepos.js:83-118`), worktree creation and naming (`:417-488`), dirty/busy refusal.
- Run/Stop protocol: `profile.json` / `run.json` / `app.log`, detached start, deterministic stop (`src/harnessRun.js` in full), status machine.
- Prompt library (writing style, rich blocks, ask guidance, secrets, place note, next-step rules) — copy the wording from `src/copilot/cli.js:296-536`, retarget the tool names.
- Question card UX, approval UX design, attachments pipeline, quotes, secret guard, presence/notifications logic, source-control polling and chips.
- `pre-push` hook, cost ledger shape, session menu semantics.

**Rewritten (Copilot-specific):**
- The whole run contract (`buildArgs`) → PI session factory.
- Event normaliser (`sessionLog.js`, `runner.js` event handling, `subagents.js`) → PI event mapping.
- Session store/hiding (`cliSessions.js`, two Copilot homes) → PI `SessionManager` + our index.
- ACP model/agent discovery (`acp.js`) → `ModelRegistry` + presets.
- MCP-as-UI-channel (`askServer.js` tools) → typed custom tools + hooks.
- Auth (`auth.js` device flow) → keychain + OpenRouter key.
- Credits accounting → USD ledger.

**Dropped**: Copilot desktop-app import, "show in Copilot app", Kubernetes auto-install, Copilot plugin/skill naming conventions, `--no-ask-user` hacks, hidden prompt suffixes for log stripping.

---

## 7. Verification plan (M0 exits)

Each row is an assumption that must be proven before M1 commits to it:

| # | Assumption | Proof |
|---|---|---|
| 1 | SDK session streams text/tools for `openrouter/*` | minimal engine + real key, captured event log |
| 2 | `ask_user` can block a turn and resolve from the UI | tool awaits a promise; answer arrives; abort path tested |
| 3 | `tool_call` gate blocks with a visible reason | model acknowledges the reason and continues |
| 4 | Child session behaves as a sub-agent | spawn → stream → final text → usage in ledger |
| 5 | Session dir/resume/fork under our control | create on disk, restart engine, resume, fork |
| 6 | Per-message skill selection works | `/skill:name` or prompt expansion; skill text appears in request |
| 7 | Cost per message is populated | usage event has `cost.total`; OpenRouter actual cost reconciled |
| 8 | Tauri spawns the resolved system Node (preflight) + keyring + notification | clean spawn from a GUI-launched app, readiness line, OS toast |

Anything unproven gets a written workaround in `docs/SPIKE.md` before M1 starts.

---

## 8. Remaining unknowns (tracked, not blocking)

- Whether PI exposes OpenRouter's **actual** generation cost (vs catalog estimate) per request.
- Exact API for a custom `SessionManager` directory (vs `--session-dir` CLI flag); affects `sessions/pi/` layout.
- Whether skill selection can be per-message without rewriting the prompt (resource-loader filter vs `/skill:` expansion).
- Extraction quality and caps for each document format (page/row/slide limits) before the model sees them.
- Node discovery in GUI-launched Windows apps (PATH), and AV/signing behaviour for the engine resources.
