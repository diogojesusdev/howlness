# ADR-0051: Delete history resets a session's own cost; an OpenSpec change keeps its total

- **Status:** Superseded in part by ADR-0115 (the workspace total keeps deleted spend)
- **Date:** 2026-12-26
- **Sources:** user decision in conversation (2026-12-26): "when a session history is deleted, the visual credits count should also be reset. The exception is the openspec change-related sessions which should never get reset. even if I delete all sessions I still want to keep track of the total cost of the change. Howver if i delete history of change master session, I want the change master session visual cost to be reset", and the two choices confirming the conflict with ADR-0023; `apps/engine/src/sessions.ts` (`RemoveReason`, `RemoveListener`, `clearHistory`); `apps/engine/src/features/openspec/cost.ts` (`RemovedCosts`, `removedCostOf`); `apps/engine/src/features/openspec/index.ts`; `apps/desktop/src/lib/orchestration.ts` (`leadClearNote`), `store.svelte.ts` (`clearHistory`), `components/ChatView.svelte`, `components/ScopeRail.svelte`; supersedes ADR-0023 in part (its cost and token totals clause only)

## Context

ADR-0023 made a lead (Workspace Master or Change Master) permanent and made "Delete history" clear its
conversation in place (`POST /api/sessions/:id/clear-history` → `SessionHost.clearHistory()`). It also kept the
cleared lead's lifetime cost and token totals, so its spend stayed in the workspace and change totals. Ordinary
sessions were removed with `remove()`; deleting an OpenSpec-tagged session already moved its cost into the change's
`RemovedCosts` (`<dataDir>/openspec/removed-cost/<scopeId>.json`), so a change's total survived its sessions being
deleted.

The user asked that deleting a session's history also reset the session's own visual credits count, with one
exception: OpenSpec change-related spend must never be reset, because the total cost of a change has to survive even
deleting every session. Clearing the history of a Change Master must reset that Change Master's own visual cost. The
user was shown that this conflicts with ADR-0023 and chose: the session's own cost resets while a change keeps its
total, and the Change Master card keeps showing the change total while its own chat header cost and per-session cost
entry go zero/absent.

## Decision

- **Clearing a session's history zeroes its own spend.** `SessionHost.clearHistory()` resets `costUsd = 0`,
  `credits = null`, `copilotCreditsBefore = undefined`, `tokens = 0` and the input, output, cache-read and cache-write
  token counters on the record. Identity, title, scope, OpenSpec change tag, preset, skills, settings, published
  artifacts and attachment numbers stay; the next turn accepts no carry-over and accumulates fresh spend. The
  published summary carries the zeroed figures, so the chat header cost, the rail row/card and the workspace total
  (`store.spend`, which sums session `costUsd`) drop accordingly. This applies to any session whose history is
  cleared through the API, including an ordinary OpenSpec stage session and a Workspace Master.
- **A cleared or deleted OpenSpec change-related session keeps its spend in the change's total.** `addRemoveListener`
  listeners receive a third argument, `reason: 'deleted' | 'cleared'`. `clearHistory()` notifies them with `'cleared'`
  after removing the old conversation's sub-agents and hidden hook runs, while the old totals and Copilot conversation
  are still on the record and before zeroing them. OpenSpec's listener already records each removed session's
  `costUsd` (and `credits` when present) into `RemovedCosts` per change and stage by resolving the OpenSpec tag through
  the parent chain; it now does so for cleared sessions too. `StageRunner.detail`'s cost adds those items to the
  change's total (the `Deleted sessions` row of `creditsByStep`'s breakdown), while the zeroed session itself drops
  out of the per-session `cost.sessions` list. The change's total is unchanged and still includes that spend after
  every session of the change has been deleted or cleared.
- **A Change Master card keeps showing the unchanged change total.** Clearing a Change Master's history resets its
  own chat header cost chip and its per-session cost entry (they reflect its zeroed record), while the Change Master
  card and the change's cost breakdown keep the change total, old spend included under `Deleted sessions` (when the change has
  another session, the card keeps showing the full change total; an empty change keeps its total from the removed
  cost file). The Change Master card is not changed to show the session's own cost instead.
- **ADR-0023's lead lifecycle rules stand.** Leads are still never deleted or archived, and their history is still
  cleared in place with the same record and rail row. Only its cost/token-keeping decision and consequence are
  superseded by this ADR.

## Why / alternatives considered

The user's rule is that cleaning up a session's conversation should clean its displayed spend too, but a change's
accumulated cost is history the user must keep even after every session is gone; the Change Master's own spend is
the one thing its history clear removes from the session view, while the change card still reports the change. The
alternatives were keeping cleared sessions' totals on their record (ADR-0023's rule, rejected because the session's
visual credits would not reset), or resetting the change total as well (rejected because deleting all sessions would
lose the change's cost record). The user chose the split above.

## Consequences

- `RemoveListener` takes a third `reason` argument; listeners that ignore it keep working, and the OpenSpec listener
  treats deleted and cleared sessions the same for the change total.
- Only clears from now on reset spend. Sessions cleared under ADR-0023 keep their stored totals; there is no migration.
- Removing a workspace folder still forgets its `RemovedCosts` file, so removing the folder loses the preserved
  change spend; deleting or clearing every session of a kept OpenSpec workspace does not.
- ADR-0023's Decision sentence listing "cost and token totals" among what a cleared lead keeps, and its Consequences
  bullet saying clearing keeps lifetime cost and token totals, are superseded by this ADR; the rest of ADR-0023
  remains accepted. Its Status and index row are marked `Superseded in part by ADR-0051`.
- `leadClearNote` (the Clear dialog's note) tells the user the session's own cost and tokens reset, and for a Change
  Master that its spend stays in the change's total.
