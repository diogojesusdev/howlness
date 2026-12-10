# Rename the grilla session mode to grill

## Goal
The session mode currently called `grilla` is called `grill` everywhere: protocol type, engine guidance, agent tool
descriptions, and the mode picker. Behaviour is unchanged.

## Steps
1. `SessionMode` in `packages/protocol` becomes `'autopilot' | 'normal' | 'grill'`.
2. Engine: `SESSION_MODES`, guidance text (`GRILL`), tool descriptions.
3. Saved sessions that stored `grilla` keep working: `parseSessionMode` maps it to `grill`.
4. Desktop `Pickers.svelte` entry id.
5. Update `apps/engine/test/session-mode.test.ts`.

## Done
- No `grilla` left outside the legacy mapping, its test, and archived plans.
- Engine typecheck, desktop check and session-mode unit test pass.
