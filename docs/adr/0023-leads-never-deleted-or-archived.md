# ADR-0023: Leads are never deleted or archived; their history can be cleared in place

- **Status:** Superseded in part by ADR-0051 (its cost and token totals clause only)
- **Date:** 2026-12-21
- **Sources:** user decision in conversation (2026-12-21): "Change master sessions should never be deleted nor archived!" and "both, can never be deleted or archived but their history can still be cleaered/deleted. They shgould never disappear from the sidebar (chgange masters can right now)"; `apps/engine/src/sessions.ts` (`archive`, `remove`, `clearHistory`); `apps/engine/src/main.ts` (`POST /api/sessions/:id/clear-history`); `apps/desktop/src/lib/components/ChatView.svelte`, `ScopeRail.svelte`, `ClearSessionDialog.svelte`; `apps/desktop/src/lib/store.svelte.ts`; supersedes ADR-0020

## Context

ADR-0020 stopped a Change Master from being archived, even by the engine, but left two ways for a lead to disappear:
`SessionHost.archive()` still allowed the app's `system` calls to archive a Workspace Master, and `SessionHost.remove()`
refused a lead only for non-system callers. The Clear dialog's "Delete history" used that path through
`POST /api/sessions/:id/forget` (`remove(id, { system: true })`) and then reopened a fresh lead. For a Change Master of
an archived change the reopen refused with 409 ("The change is archived."), so the record was gone and nothing replaced
it: the change's group in the rail lost its Change Master card. The user's rule is that neither kind of lead may ever be
deleted or archived, and that a Change Master must never disappear from the sidebar; its history can still be deleted.

## Decision

- **A lead is never deleted or archived, by anyone.** A lead is a Workspace Master (one per workspace) or a Change Master
  (one per OpenSpec change, `kind: 'workspace-master'` tagged `{ change, stage: null }`). `SessionHost.remove()`
  refuses any lead with the existing `LEAD_KEPT` 409, with no `system` bypass, and its child and hidden-hook-run cascades
  skip leads; `SessionHost.archive()` refuses archiving any lead even for the engine. Restoring a lead archived under
  the earlier rule stays allowed (the OpenSpec reconcile restores one). No internal path (reconcile, stage-superseded
  archiving, the agent `archive_sessions` tool, a parent's delete cascade) can remove or archive a lead.
- **Delete history on a lead clears its conversation in place.** `POST /api/sessions/:id/clear-history` calls
  `SessionHost.clearHistory(id)`: it stops a running turn, drops the live runtime and its backend conversation pointer,
  removes the old conversation's sub-agents and hidden hook runs, clears the timeline and the conversation-bound meta
  (questions, secrets, approvals, subagents, queue, inbox, goal and todos, turns) and resets per-turn record state
  (state, `requestAt`, `lastResult`, `lastTurnEndedAt`, `stoppedBy`, pending picks, taint, recoveries, context tokens and
  compactions). The record itself stays — same id, title, scope, OpenSpec change tag, preset, skills, settings, cost and
  token totals and attachment numbers — and its published artifacts stay; the next message starts a fresh agent
  conversation on the same record. `POST /api/sessions/:id/forget` and the desktop `forgetSession` helper are removed.
- **The desktop clears leads in place.** "Delete history" on a Workspace Master or Change Master (the chat Clear
  dialog and the rail lead card's Clear… menu) calls `store.clearHistory(id)` and leaves the row where it is: no
  forget, no reopen of a fresh lead that could refuse an archived change. Ordinary sessions keep today's delete-and-new-
  draft behaviour. The dialog says a lead's history is deleted while the lead stays in the sidebar, empty.
- **The rail always shows a lead that exists.** A Change Master of an archived change or of a change whose folder is
  gone stays listed (the change group's lead card follows the session record, which now survives history clears).

This ADR supersedes ADR-0020.

## Why / alternatives considered

The user decided both kinds of lead can never be deleted or archived, while their history can still be cleared. The
earlier design — allow `system` removal via "forget" and recreate the lead — was rejected because a lead of an archived
change cannot be recreated (409) and silently disappeared from the rail, and because a recreated lead loses its id and
the links (launched sessions, watchers) that point at it. Clearing in place keeps the same session and its place in the
rail while still deleting the conversation the user asked to delete.

## Consequences

- Leads are permanent rows in the rail; changing that needs a new decision and a new ADR.
- `LEAD_KEPT` reads as the rule: leads are always kept, can never be deleted or archived, and only their history can be
  cleared.
- Clearing a lead's history keeps its lifetime cost and token totals (spend stays in the workspace and change totals)
  and its published artifacts; it deletes its sub-agents and hidden hook runs of the old conversation.
- The `forget` route no longer exists; callers use `clear-history`. Old leads archived before this rule are restored
  when their folder is reconciled.
