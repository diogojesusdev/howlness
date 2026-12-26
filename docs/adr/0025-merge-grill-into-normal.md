# ADR-0025: Two session modes only; normal carries grill's adversarial instructions

- **Status:** Accepted (autopilot tool access: superseded by ADR-0052)
- **Date:** 2026-12-21
- **Sources:** user decision in conversation (2026-12-21): "Lets make the \"grill\" mode the new \"normal\" and we'll just have normal (change the normal mode instructions to be those of the current grill mode) and autopilot"; commits `5e91337` (mode selector: autopilot, normal, grilla), `267a4fa` (renamed grilla to grill), `4e10421` (normal asks when a choice really matters); `apps/engine/src/session-mode.ts`, `packages/protocol/src/index.ts`, `apps/desktop/src/lib/components/Pickers.svelte`

## Context

Sessions have had three modes since `5e91337`: autopilot keeps going until the goal is done and asks only when
truly blocked; normal was the default and, since `4e10421`, asked once via `ask_user` only when a costly choice was
otherwise undecided; grill was adversarial, thinking harder about each decision and asking one focused question
whenever anything was unclear. Normal and grill were two escalating stances on the same question of when an agent
may stop to ask. The user decided to keep only two modes and make the adversarial stance the default.

## Decision

- **Only two modes exist: `autopilot` and `normal`.** `SessionMode`, the engine's mode catalog and the picker offer
  just those two; `grill` is gone as a selectable mode.
- **Normal carries the former grill instructions.** The block is headed `Session mode: NORMAL` and keeps the same
  body: be adversarial and careful, challenge flaws, hidden costs and simpler approaches, call `ask_user` once with
  one focused question whenever anything is unclear, ask again for each new unclear point, and only start a step
  once it can explain exactly what it is doing and why. The old "ask only when a choice really matters" block is
  dropped.
- **Autopilot is unchanged.**
- **Saved sessions migrate.** A record saved as `grill` (or the older `grilla`) reads and migrates to `normal`,
  including its announced mode, so the session keeps the same instructions without looking like a mode switch; the
  legacy values are still accepted wherever an input mode is parsed.
- **Unattended sessions still get no normal block.** Leads, hook runs, reviews, runbooks, sub-agents, OpenSpec stage
  runs and agents without `ask_user` keep the existing gate (`asks`), because the block tells the agent to call
  `ask_user`, which those sessions cannot or must not do.

## Why / alternatives considered

The user's decision: merge grill into normal and keep only normal and autopilot. Keeping grill as a third mode was
rejected because the two ask stances collapse into one; keeping the old, lighter normal block alongside the grill
text as a separate mode was rejected for the same reason. Giving the new normal text to unattended sessions was
rejected: they never received normal's asking block, and instructing them to ask would conflict with how they run.

## Consequences

- Every ordinary session now runs with the adversarial instructions by default and may ask more questions, one at a
  time; the old lighter normal behaviour is no longer available as a mode.
- Unattended sessions behave as before.
- Saved `grill`/`grilla` sessions keep their adversarial instructions under the name `normal`.
- Changing normal's ask stance or adding a mode back needs a new decision.
