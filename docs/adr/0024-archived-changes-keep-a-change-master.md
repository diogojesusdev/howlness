# ADR-0024: Archived changes keep a Change Master, even an empty one

- **Status:** Accepted
- **Date:** 2026-12-21
- **Sources:** user decisions in conversation (2026-12-21): "Please recover so that example-change has its change master session again"; "even archived openspec changes should have a change master session"; "it should never even archive/delete the change master session"; `apps/engine/src/features/openspec/runner.ts` (`changeMaster`, `reconcileChangeMasters`), `apps/engine/src/features/openspec/changes.ts` (`findChange`), `apps/engine/src/features/openspec/routes.ts`, `apps/desktop/src/lib/openspec/rail.svelte.ts`, `SuggestedPrompts.svelte`; follows ADR-0023

## Context

ADR-0023 made a Change Master permanent (never deleted or archived), but creating or opening one for an archived change
still refused with 409 ("The change is archived."). A Change Master deleted before that rule could therefore not be
recovered: the rail showed the archived change's sessions under its `not active` group with no Change Master card, and
opening the group did not bring one back. The user asked for the deleted Change Master of `example-change` to be
recovered, decided that archived changes should have a Change Master session too, and that a Change Master must never
be archived or deleted with its change.

## Decision

- **An archived change can have a Change Master.** `changeMaster()` and `POST /changes/:change/change-master` no longer
  refuse an archived change: opening one creates (or reuses) an empty Change Master tagged `{ change, stage: null }`
  exactly as for an active change, leaving it covered by ADR-0023 (never deleted or archived). An archived change is
  found by its dated folder id (`2026-11-30-<id>`) or by its change name without the date (`<id>`, the name sessions
  carry), so its detail, files, sessions and Change Master resolve the same way.
- **Reconcile creates one for archived changes that still have sessions.** `reconcileChangeMasters` (run on the
  OpenSpec overview read and before opening a Change Master) restores archived masters as before, then creates an
  empty Change Master for each archived change in that scope that has non-lead sessions of that scope and no Change
  Master yet. It is idempotent, uses the same lead lock per scope and change, never creates one for an archived change
  with no sessions (so a store's old archive does not fill the rail with empty Change Masters), and ignores sessions of
  another scope. A backend that cannot start a session yet only logs the failure; the next reconcile tries again.
- **An archived change's Change Master is read-only.** Its stages cannot start (`refusal` already answers "The change
  is archived."), its instruction tells it not to call `openspec_run_stage` or offer stages, its suggested prompts use
  the archived suggestions only (never the stage-oriented example asks), and the rail's lead card offers no stage
  action — it only opens the session. Published files and specs stay readable.
- **The rail shows the Change Master card on an archived change's group.** A group for an archived change (it appears
  when the change still has sessions or a Change Master) carries the LeadCard even before a master exists; clicking it
  calls `openChangeMaster`, which now creates one. Archived changes with no sessions and no Change Master stay out of
  the rail.

## Why / alternatives considered

The user wanted `example-change`'s Change Master back and decided that archived changes generally should have one while
never losing it again. Recovering only that one change by hand was rejected: the rule should hold for every archived
change with work in it, and the user's installed app must pick it up from the normal reconcile without touching their
data folder. Creating a Change Master for every archived change was rejected because a store with many old archived
changes would fill the rail with empty leads; only archived changes that still have sessions (or a master) keep a
group. Starting stages of an archived change was rejected: its stages are closed, so letting the Change Master act as
if they were open would only fail.

## Consequences

- An archived change with sessions gets a fresh, empty Change Master on the next reconcile after the engine runs this
  code (the old deleted conversation cannot be recovered). In the user's app, `example-change` gets its Change Master
  back this way.
- The archived change's rail group shows a Change Master card, even before one exists, and the card opens it.
- Archived changes with no sessions are unchanged: no Change Master, no group.
- Changing the auto-create rule or the read-only stance needs a new decision.
