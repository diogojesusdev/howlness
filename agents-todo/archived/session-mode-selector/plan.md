# Session mode selector

## Goal

A new picker on AI sessions (next to agent / model / effort / skills) to choose the session **mode**:

- **autopilot** — only stops to ask the user when it truly cannot continue; otherwise keeps going until the goal is reached.
- **normal** — today's behaviour (default).
- **grilla** — adversarial: reasons harder about each decision and asks the user whenever something is unclear or not fully understood.

## Steps

1. `packages/protocol`: add `SessionMode` type + `SESSION_MODES`, `mode` on `SessionSummary`, create/configure inputs.
2. Engine: persist `mode` on the session record (default `normal`, migrate old records), accept it on create and
   `configure`, and inject a per-mode guidance block into every prompt so a mid-session switch takes effect on the
   next turn (works for both the PI and Copilot backends).
3. Desktop: `mode` pick in the store and a Mode picker in `Pickers.svelte`.
4. Unit tests for the guidance + configure; `npm run verify`; look at the picker in the UI.

## Done when

- The picker shows autopilot / normal / grilla, persists on the session, and changing it applies from the next turn.
- `normal` adds nothing to the prompt (identical to current behaviour).
- `npm run verify` passes.
