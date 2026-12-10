# Surface provider errors and reject impossible keys

## Goal

A failed provider request must show up in the chat as an error, and a key that cannot possibly work must be refused when it is saved. Today a wrong key produces a silent dead turn, which is how a GitHub token sat in the OpenRouter slot unnoticed.

## Why

Observed on 2026-12-09 in the desktop app (`main`, app data `%APPDATA%\com.howlness.app`):

- Settings → OpenRouter → API key accepted a GitHub token (`ghp_…`). The shell encrypted and stored it, the engine put it in `OPENROUTER_API_KEY`, and PI sent `Authorization: Bearer ghp_…` to OpenRouter.
- OpenRouter answered `401 {"type":"error","error":{"type":"authentication_error","message":"Missing Authentication header",…}}` on the `anthropic-messages` path and `401: {"message":"Missing Authentication header","code":401}` on the `openai-completions` path. Verified by hand: OpenRouter only reads `Bearer sk-or-…` as a key, so any other token reads as a missing header.
- The user saw two messages ("HEY", "hi") and **no reply and no error**. The PI session log held `stopReason: "error"` with that `errorMessage`, but the app rendered nothing.

Root cause of the silence, in `apps/engine/src/sessions.ts`:

- `case 'message_end'` (~line 1437) reads only `message.role`, `message.content` and `message.usage`. When the turn fails, the assistant message carries `stopReason: 'error'` and `errorMessage` with empty content, so `text.trim()` is falsy, no timeline item is appended, and `#hub.publish({ type: 'message.end' … })` sends an empty string.
- `#settle(live, false)` (~line 1252) then publishes `run.end` with `reason: 'done'` — a failed turn is reported as a successful one.
- The error path that already works is `#failRun` (~line 1278): it appends `{ kind: 'error' }` to the timeline, publishes `run.end` with `reason: 'error'` and `error`, and emits a notice. The UI already renders that (`ChatView.svelte` ~line 596, error banner with Retry). The provider-error path simply never reaches it.

Secondary gap: nothing checks the shape of the key. `SettingsPage.svelte` `saveKey()` (~line 84) accepts any non-empty string, and `apps/desktop/electron/ipc.ts` `howlness:set-api-key` writes it as-is. OpenRouter itself is explicit that a non-`sk-or-` key is a mistake ("check that it is not picking up OPENAI_API_KEY or ANTHROPIC_API_KEY"), so refusing it early is both safe and cheap.

## Steps

### 1. Report provider errors instead of swallowing them (engine)

In `apps/engine/src/sessions.ts`, `#onEvent` → `case 'message_end'`:

- Read `stopReason` and `errorMessage` from the message alongside the existing fields.
- When `stopReason === 'error'` (or `errorMessage` is set), append a `{ kind: 'error', id: timelineItemId('err'), at: nowIso(), text }` timeline item and publish `{ type: 'notice', level: 'error' }` — reuse the exact shape `#failRun` already uses, so no UI change is needed.
- Do not append an empty assistant item (current behaviour is correct there).
- Keep `message.end` published so the transcript stays consistent, but do not report the run as clean: `#settle` must publish `run.end` with `reason: 'error'` and the message when the turn ended on `stopReason: 'error'`. The simplest shape: let `#settle` take the error, or route this case through `#failRun` with the provider message. Pick one, and make sure the session does not stay `running` and the queue still drains (a failed turn should not block the next queued message the way an abort does — decide and state it in the commit).
- Friendly text: when the message is an OpenRouter 401, say what to do. A key that is not `sk-or-…` should read as "this is not an OpenRouter key", not as a raw JSON blob. Map only what you can recognise; pass anything else through unchanged.

### 2. Reject a key that cannot be an OpenRouter key (UI + IPC)

- `apps/desktop/src/lib/components/SettingsPage.svelte` `saveKey()`: before writing anything, reject a value that does not start with `sk-or-`. Show the reason in the existing error toast (`store.toast('error', …)`), naming the problem: a `ghp_`/`github_pat_` value is a GitHub token, `sk-ant-` is Anthropic, `sk-proj-` is OpenAI. Keep the field's contents so the user can fix or clear it instead of retyping.
- Put the check where it can be tested and reused: a small pure helper (e.g. `apps/desktop/src/lib/keyShape.ts` with a unit test next to it) rather than inline conditionals in the Svelte file. It must not be fooled by surrounding whitespace, and it must accept a real `sk-or-v1-…` key.
- `apps/desktop/electron/ipc.ts` `howlness:set-api-key`: refuse the same shapes at the IPC boundary, so the browser path cannot bypass the check. Return a clear error message; the page already catches it.
- Do not enforce this on the engine's `POST /api/settings` beyond what the shell does — the engine accepts a key for the current run only (`apps/engine/src/main.ts` ~line 251) and an over-strict check there would break the browser dev flow, which has no shell. If you do add it, keep it advisory.

### 3. Say which key is in use, without printing it

The status block (`SettingsPage.svelte` ~line 212, `store.app?.openrouter ? 'key configured' : 'no key'`) only proves *something* is stored. It cannot tell a good key from a bad one, which is what made this hard to spot.

- Add a non-secret fingerprint to `/api/state` (e.g. `openrouterKeyHint`: the first 9 characters and the last 4, `sk-or-v1-…VVNa`), computed from `openRouterKey()` in `apps/engine/src/config.ts` / `main.ts` ~line 124. Never send the full key.
- Show the hint in the status block. A `ghp_gvrZ0…VVNa` sitting under "OpenRouter" would have been obvious immediately.
- Keep `openrouter: boolean` as it is; other code depends on it.

### 4. Tests

Engine (`apps/engine/test`, unit where possible, integration where the turn path is involved):

- A failed assistant message (`stopReason: 'error'` with an `errorMessage`) appends an error timeline item and does not append an empty assistant item.
- The same turn ends with `run.end` `reason: 'error'`, and the session is not left `running`.
- A normal turn is unchanged: assistant item appended, `reason: 'done'`.
- An OpenRouter 401 with a non-`sk-or-` key produces the human-readable message; an unrecognised error passes through verbatim.

Desktop:

- The key-shape helper: accepts `sk-or-v1-…`, rejects `ghp_…`, `github_pat_…`, `sk-ant-…`, `sk-proj-…`, empty and whitespace-only.
- `SettingsPage` behaviour is covered by the helper test; do not add a component test harness just for this.

## Done when

- A wrong key produces a visible error in the chat with the provider's reason and the Retry button, not an empty turn.
- `run.end` reports `reason: 'error'` for that turn, and the next queued message still runs.
- Saving a `ghp_…` value in Settings is refused with a message that says it is a GitHub token, and nothing is written to `openrouter-key.bin` or the engine env.
- The status block shows a key fingerprint, and it never contains the full key.
- `npm run verify` passes, and the behaviour is checked in the **Electron window** (`npm run app`), not only the browser dev server: this is a shell/IPC path, so the browser proves nothing about it.

## How to reproduce the original bug

1. In the Electron window, Settings → OpenRouter → API key, paste any GitHub token (`ghp_…`, 40 chars) and Save.
2. Start a Scratch session, send "hi".
3. Today: the message appears and nothing follows. With this change: an error banner explains the key is not an OpenRouter key, or (if it reaches OpenRouter) the provider's 401 text, with Retry.
4. Clean up: save a real `sk-or-v1-…` key, or clear the field, so the bad key is not left in `%APPDATA%\com.howlness.app\openrouter-key.bin`.

## Notes

- Evidence lives outside the repo (`%APPDATA%\com.howlness.app\sessions\pi\*.jsonl`, `openrouter-key.bin`, `settings.json`). Do not commit any of it, and do not print a key while debugging — compare prefixes only.
- `#failRun` also sets `record.state = 'error'`. Reusing it for provider errors is the smaller change, but check that a provider error should really mark the session `error` rather than `idle` with an error item; pick one and be consistent with what the sidebar shows.
- The current run was diagnosed while a *stale* `pi-agent/models.json` (the `mock` provider) was on disk. That is unrelated to this bug — the 401 came from a real OpenRouter call — but if fake-mode leftovers turn out to affect model resolution, note it here rather than widening this plan.
- Not verified yet: whether the same silent-turn path also hides errors on the Copilot backend (`apps/engine/src/copilot/session.ts` maps `stopReason`). Check it while you are in `sessions.ts` and add a line here if it does.

## Outcome

- Provider failures: `message_end` records the provider's error (`stopReason: 'error'` / `errorMessage`) and `agent_settled` reports the run through `#failRun`. The session ends in state `error` with an error item and Retry; the queue is **not** drained (the next message would hit the same failure), the user decides. An error followed by a good message (PI's own retry) clears it.
- Copilot backend: no silent path. ACP errors reject `prompt()` and already reach `#failRun`; only `cancelled` is read from `stopReason`.
- Key shape: `apps/desktop/src/lib/keyShape.ts`, used by `SettingsPage.saveKey()` and by the `howlness:set-api-key` IPC handler. The engine's `POST /api/settings` is unchanged.
- `/api/state` carries `openrouterKeyHint` (`sk-or-v1-…VVNa`), shown in the Settings status block.
- Mock provider: `[fail]` in a prompt answers 401 like OpenRouter does, for the integration test.
- Not verified: the Electron window (IPC refusal and the credential-manager path). The Settings toast was checked in the browser dev server.
- Found while landing: the test lists in `scripts/chat-suite.mjs` were hand-written and ten test files, including this feature's own, were on no list. Fixed in `fix-test-lists`. (An earlier version of this note wrongly blamed `vitest.integration.config.ts` for keeping `engine.integration.test.ts` out of `verify`; that file is only used by the per-package script.)
