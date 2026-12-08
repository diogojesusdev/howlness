# M0 spike results

What was proven while building the first implementation, with the evidence.

| # | Assumption | Result | Evidence |
|---|---|---|---|
| 1 | PI SDK loads and streams on this machine | **Proven**, but only on Node ≥ 22.19 | Node 22.14: `import('@earendil-works/pi-coding-agent')` throws `Cannot read properties of undefined (reading 'bind')`. Node 22.23.5: 158 exports load. |
| 2 | In-process session streams text/tools for the provider | **Proven** | Engine integration test: create session → `message_update` deltas → `message_end`; chat shows user + assistant items. |
| 3 | `ask_user` can block a turn and resolve from the UI | **Proven** | Mock `[ask]` produces a question card; `POST /api/sessions/:id/answer` resolves the tool call and the turn continues. Integration test asserts the answer is stored. |
| 4 | `tool_call` gate blocks a call with a visible reason | **Proven** | On a `bash` call in “safe” mode the engine emits an approval card; `allow_session` executes (`echo hello…` → `ok=True`) and adds the tool to the session allow-list. Deny reasons are returned as `{ block, reason }` to the model. |
| 5 | Session dir / resume / fork under our control | **Partially proven** | `SessionManager.create(cwd, dir)` and `SessionManager.open(file, dir, cwd)` are used; the session file path is recorded per session and reopened on the next prompt. Fork is exposed by PI (`AgentSessionRuntime`) but not wired into the UI yet. |
| 6 | Per-message skill selection | **Not proven with a real skill** | The engine prefixes `/skill:<name>` and passes `expandPromptTemplates: true`. Needs a session with a real `SKILL.md` to confirm. |
| 7 | Per-message cost is populated | **Proven** | `message_end.message.usage.cost.total` feeds the session ledger; mock pricing produced `$0.00094` after one answer. OpenRouter's own generation cost is not reconciled yet. |
| 8 | Tauri spawns the engine, keyring, notifications | **Proven** | `cargo check` passes (Tauri 2.13, plugins, keyring 3). The Rust shell resolves Node (≥ 22.19), spawns the engine, parses `HOWLNESS_READY {...}` and exposes `engine_info`. Verified live over the WebView2 CDP port: the window renders, `engine_info` returns a port/token, `restart_engine` replaces the engine (port 59408 → 55886) and the UI reloads onto it, and closing the window hides it to the tray while the process keeps running. |

## What the API actually looks like (as built)

- `createAgentSession({ cwd, agentDir, modelRuntime, model, thinkingLevel, sessionManager, resourceLoader, settingsManager, customTools, tools, excludeTools })`.
- `session.subscribe((event) => …)` with `message_update` (`text_delta`, `thinking_delta`), `tool_execution_start/update/end`,
  `message_end` (authoritative message), `agent_settled`, `compaction_*`, `queue_update`, `auto_retry_*`.
- `session.prompt(text, { images, expandPromptTemplates, source })`, `steer()`, `followUp()`, `abort()`, `setModel()`,
  `setThinkingLevel()`, `bindExtensions({ mode: 'print' })`.
- Extensions are plain factories in `DefaultResourceLoader({ extensionFactories })`; `pi.on('tool_call', …)` returns
  `{ block: true, reason }`.
- `SessionManager.create(cwd, sessionDir)` / `SessionManager.open(file, sessionDir, cwd)`.
- `ModelRuntime.create({ authPath, modelsPath, allowModelNetwork, refreshOnCreate })`; `getAvailable(provider)` returns
  models with catalog pricing.
- PI ships no permission system and no sub-agents; both are ours (`apps/engine/src/pi/permissions.ts`, `sessions.ts`).

## Deviations from the plan

- **No bundled Node**: the plan's fallback (D9) is what shipped: the app requires Node ≥ 22.19 and the Rust shell
  resolves it (env override, Program Files, LocalAppData, fnm/volta/scoop, `PATH`), then shows a setup screen if missing.
  Development uses `.tools/node/node.exe` (22.23.5) because the machine's system Node is 22.14.
- **Mock provider added**: a deterministic OpenAI-compatible server (`src/pi/mock.ts`) so the app and tests run without a
  key; the UI says "mock provider".
- **Reviews v1 is a first cut**: diff from `gh pr diff`, reviewers write `findings.json`, judge merges, drafts post as one
  review. Live review-file rendering and comment-thread reconciliation are follow-ups.
- **Artifacts** are a file browser/editor over the scope folder (no per-worktree switch yet).
- **Fork** is available in PI but not surfaced in the session menu yet.
