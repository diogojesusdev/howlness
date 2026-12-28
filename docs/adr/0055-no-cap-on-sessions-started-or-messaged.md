# ADR-0055: No cap on how many sessions an agent starts or messages

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** user request in conversation (2026-12-28): "remove that 3 sessions per turn limit, please"; `docs/PLAN.md` §13 C1; commit `e15bcf39`; `apps/engine/src/coordination.ts`

## Context

An agent could start or message at most three sessions per message of the user's, and send at most three messages in
one turn. Both numbers came from the legacy tool (`PLAN.md` C1). The first also stopped app reports and messages from
other sessions from giving an agent fresh room, so two sessions could not keep each other going. The cap on sessions
working at once had already been removed (`e15bcf39`).

## Decision

howlness does not limit how many sessions an agent starts or messages: not per turn and not per user message. This
covers `start_session`, `message_session`, the lead hand-off tools and `openspec_run_stage`.

A Workspace Master still starts one session per turn, and one OpenSpec stage per turn, because it waits for the result.
The per-turn caps on renames, archives, configuration changes and waits stay.

## Why / alternatives considered

The user asked for the limit to be removed; no further reason was given. How much work runs at once is left to the
project's instruction files, as in `e15bcf39`.

## Consequences

- Nothing in the engine now ends a loop of sessions messaging or reporting to each other. The user's Stop does.
- Adding a cap back, of any number, needs the user's decision.
