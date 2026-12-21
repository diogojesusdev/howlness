# ADR-0020: A Change Master session is never archived

- **Status:** Superseded by ADR-0023
- **Date:** 2026-12-21
- **Sources:** user decision in conversation (2026-12-21): "No, change master sessions should never be archived!"; `apps/engine/src/features/openspec/runner.ts` (`reconcileChangeMasters`, `changeMaster`); `apps/engine/src/sessions.ts` (`archive`); `docs/PLAN.md` §1 L3

## Context

A Change Master is the one session that coordinates an OpenSpec change (`kind: 'workspace-master'`, tagged
`{ change, stage: null }`). Until now it followed its change: when the change was archived, `reconcileChangeMasters`
archived its Change Master too, and when the change was active again the Change Master was brought back (PLAN §1 L3).
Archiving the change `example-change` therefore archived its Change Master
(`Change Master · example-change`), which the user did not expect.

## Decision

A Change Master session is never archived, by anyone:

- `SessionHost.archive()` refuses to archive a Change Master even with `{ system: true }`, returning the existing
  `LEAD_KEPT` 409, so no engine path (reconcile, superseded stages, the Archive stage) can archive one.
- `reconcileChangeMasters` does not archive a Change Master when its change is active, archived or its folder is gone;
  a Change Master that is already archived is restored (`archive(id, false, 'system:reconcile')`) when the folder is
  reconciled.
- When several Change Masters exist for one change (for example after a rename opened a fresh one), the oldest is the
  one `changeMaster` and `changeMasterOf` reuse; no duplicate is archived or deleted.
- The Workspace Master rule is unchanged: only the app's own `system` calls may archive it, and user/agent callers get
  the same 409.

## Why / alternatives considered

The user made the decision directly after the change archive took its Change Master away. The earlier design (archive
with the change, restore when the change is active again) was rejected: the Change Master keeps the change's
coordination history and should stay reachable even while the change is archived or its folder is gone.

## Consequences

- Archiving an OpenSpec change only moves the change folder; its Change Master stays in the rail and can still be
  opened.
- Change Masters archived under the earlier rule are restored the next time the workspace's change list is reconciled
  (opening the change panel or a Change Master runs it), without editing stored data by hand.
- The engine cannot archive a Change Master to tidy duplicates; duplicates stay and the oldest is the active one.
  Changing this needs a new ADR.
