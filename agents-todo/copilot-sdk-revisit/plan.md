# Plan: revisit the Copilot SDK migration

## Goal

Remember to re-check whether the Copilot backend can move from the hand-written ACP client
(`apps/engine/src/copilot/`) to `@github/copilot-sdk`, and migrate when the blocker clears.

This is a **waiting** item, not work to start now. Do not pick it up until the trigger fires.

## Why

The spike proved the SDK loses **no features** — it even keeps blocking approval cards and
question cards, which was the assumed casualty — and gains steering, plan events, sub-agent
events, and credits straight from the event stream. It also deletes ~1,600 lines of wire code.

The one blocker is version lockstep:

```
SDK protocol version mismatch: SDK supports versions 3-3,
but server reports version 4.
```

`@github/copilot-sdk@1.0.34` speaks protocol 3; the installed `GitHub Copilot CLI 1.0.124-3`
speaks protocol 4. `COPILOT_CLI_PATH` / `RuntimeConnection.forStdio({ path })` exist but cannot
bridge a protocol gap. So adopting it today means shipping the SDK's own pinned CLI (424 MB,
cached under `%LOCALAPPDATA%\copilot-sdk\cli\`) instead of using whatever `copilot` the user
already has — which loses enterprise policy and version tracking.

Full evidence: [`docs/COPILOT-SDK-SPIKE.md`](../../docs/COPILOT-SDK-SPIKE.md).

## Trigger

Pick this up when **any** of these is true:

1. A published `@github/copilot-sdk` reports a protocol version the current user CLI also
   speaks — i.e. the mismatch error above no longer appears against a stock install.
2. The product decision is made to ship a bundled Copilot CLI (installer size and version
   pinning accepted).

## Steps

1. Re-run the mismatch check first. It is one line and decides everything else:

   ```js
   const client = new CopilotClient({
     mode: 'coding-agent',
     connection: RuntimeConnection.forStdio({ path: userCliPath }),
   });
   await client.start(); // throws "protocol version mismatch" if still blocked
   ```

   Reuse the probe scripts described in the spike report (`.tmp-spike/probe*.mjs` there).

2. If it passes, re-check the three things the spike could **not** exercise: plan/todos events
   (`session.plan_changed`, `session.todos_changed`), sub-agent events (`subagent.*`), and
   `SessionConfig.mcpServers`.

3. Map the SDK permission request kinds (`shell`, `write`, `read`, `path`, `mcp`, `url`,
   `memory`, `custom-tool`, `hook`) onto `apps/engine/src/policy.ts`.

4. Port in this order, keeping ACP working until the last step:
   `host.ts` (status/models/auth) → `session.ts` (turns, events, permission and question
   routing) → `types.ts` (event union) → `credits.ts` (drop the `events.jsonl` scrape in favour
   of `usage_checkpoint`). Then delete `acp.ts`.

5. Replace the test seam: `apps/engine/test/helpers/fake-copilot-acp.mjs` (selected by
   `HOWLNESS_COPILOT_ACP_ENTRY`) becomes a fake `CopilotClient`. Update `copilot.test.ts` and the
   Copilot path in `engine.integration.test.ts`.

6. Set `permissionMode` per session explicitly. Do **not** rely on the machine's
   `~/.copilot/settings.json` — a user with `defaultPermissionMode: "allow-all"` suppresses the
   approval cards entirely, which would silently disable safe mode.

7. Decide the runtime story: the user's CLI via `COPILOT_CLI_PATH`, or bundled. Whichever it is,
   write it down in `docs/COPILOT-BACKEND.md` and update that document's §3 table.

## What "done" means

- The Copilot backend runs on the SDK with no ACP process spawned.
- `docs/COPILOT-BACKEND.md` describes the shipped reality, not the ACP plan.
- `npm run verify` passes, including the integration test's Copilot path.
- Approval cards and question cards are confirmed **in the desktop window**, not just in tests.
- This folder moves to `agents-todo/archived/`.

## Not in scope

- Changing the PI/OpenRouter default backend.
- Replacing howlness's own tools (emoji, next steps, My Notes, `ui_*`) with SDK equivalents —
  though `defineTool` now makes that possible as separate work.
