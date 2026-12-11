# related-next-steps

## Goal
Two things under an agent response:
1. **Related sessions**: a button per session the response launched, messaged or links to, that opens it and shows
   state, backend/model, branch or change, last activity and last result on the button itself.
2. **Proposed next steps**: typed, validated actions (start a session, OpenSpec stage, run a check, commit and push,
   open a PR, open a session, message a session, send a prompt) as buttons. Nothing runs without a click, and every
   action that touches the repo goes through the agent, so the existing approval rules apply.

## What already exists (investigated first)
- `link_sessions` tool -> `links` timeline item -> plain buttons labelled with the title only (ChatView).
- `LaunchedSessions.svelte`: launched/messaged list, orchestrators and change masters only, in the chat header.
- `suggest_next_steps` tool -> `next` timeline item -> buttons with three untyped kinds (`here` / `session` / `open`).
- OpenSpec stage start (`startStage`) is UI-only and not reachable from a proposed step.

## Steps
1. `packages/protocol/src/next-actions.ts`: the action registry (kinds, typed params, validation, resolution to an effect).
2. Engine: `suggest_next_steps` takes `action` objects, validates them against the registry (errors go back to the
   model), keeps the legacy `kind`/`prompt` steps working; mock model can propose actions.
3. UI: `NextSteps.svelte` runs an action on click; `RelatedSessions.svelte` + `related.ts` show rich session buttons
   for `links` items and for sessions the session launched or messaged (any session, not only orchestrators).
4. `docs/NEXT-ACTIONS.md` (short design), PLAN.md checklist lines.
5. Unit + integration tests, `npm run verify`, check in the running app, land.

## Done when
Both work end to end in the running app (mock model), verify is green, landed on `main`.
