# ADR-0087: A Change Master's non-stage tasks are normal sessions, tagged with the change and pinned under it

- **Status:** Accepted (cross-repo tagging and rail grouping superseded in part by ADR-0106; small in-folder work via sub-agent and start_session limits superseded in part by ADR-0113)
- **Date:** 2026-12-29
- **Sources:** the user's report that a Change Master sent local-service linking and E2E runs to a Runbook session; ADR-0023, ADR-0024, ADR-0080, ADR-0084, ADR-0086; `apps/engine/src/features/openspec/prompt.ts`, `apps/engine/src/sessions.ts` (`startSession`), `apps/desktop/src/lib/openspec/sessionsByChange.ts`, `sessionList.ts` (`pinNormalFirst`)

## Context

A Change Master delegated work that is no stage (fixing how local services link, a targeted test run) to a `Runbook`
session. That session exists to write one repo's runbook and env.json, so the work was hard to find and the name misled.
Also, a session a Change Master started with `start_session` carried no change tag, and the rail dropped untagged
children of a Change Master from both the change group and "Other".

## Decision

1. Work on a change that is not one of its stages (fixing service linking, a targeted test or E2E run, an ad-hoc
   investigation or fix) goes to a normal session started with `start_session`, with a short `title` and an `emoji`.
   `start_session` takes an optional `emoji`; one that is not an emoji is ignored and the session keeps its default.
2. A Change Master never reuses a `Runbook` session, or any stage session, for unrelated work. Checks that match a
   prepared stage still go through `openspec_run_stage` (ADR-0086).
3. The engine tags a session a Change Master starts in the change's own workspace with `{ change, stage: null }`.
   A session started in another repo of a multi-repo workspace is not tagged: its rail has no such change.
4. The rail lists a session launched by a Change Master in that change even when it is untagged.
5. In a change group the sessions that are no stage come first, directly under the Change Master card, above the stage
   sessions; each part is newest first.

## Why / alternatives considered

Tagging with `stage: null` keeps the session a normal `work` session (no stage gates, renameable, archivable) while
tying it to the change. Pinning shows ad-hoc work next to the master that owns it instead of among stage rows.
Rejected: a new "Task" stage (it would gate and name sessions that are not stages), and reusing Runbook sessions
(the confusion that prompted this).

## Consequences

- Real-model behaviour follows the prompt; the tag, the emoji and the order are enforced by code.
- A session started in another repo's workspace is not in the change group.
- Older untagged children of a Change Master now show in its change group.
