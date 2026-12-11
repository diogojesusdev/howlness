# Workspace orchestrator + per-change "change master"

## Goal

Every workspace (repo or folder, OpenSpec or not) gets one permanent **orchestrator**; every active OpenSpec change gets one
permanent **change master**. Both are always visible at the top of the rail in their own colours, can't be deleted or
archived by the user, and can be cleared like any session.

Decided with the user (2026-12-11):

- **Orchestrator** (one per workspace): sees and helps with everything in the workspace, delegates, creates sessions, talks to
  sessions. Today's orchestrator powers, unchanged.
- **Change master** (one per active change): same powers, but its instructions are about one change: status and progress, and
  everything inside its change (it can start/message that change's stage sessions, as today's per-change orchestrator does).
  What is outside its change (other changes, new changes, workspace-wide work) it hands to the orchestrator.
- The orchestrator hands change work to that change's change master. If the change doesn't exist yet, it creates the change
  first (`openspec_new_change`), then delegates to the new change master.
- Leads may message each other; no hop limit for now (the user's call). The orchestrator is woken when a change master it
  messaged finishes. The change master → orchestrator hand-off is fire-and-forget, so it never wakes the change master back.
- **Virtual rows:** the orchestrator row (under the workspace header, above the Change picker) and the change master row (first
  in its change group) are always in the rail. A real session exists only after the first message or the first delegation
  (one get-or-create, under a per-key lock). There is no "Start orchestrator" button any more.
- Not deletable, not archivable (Clear is allowed, the existing Clear session dialog). A change master is archived with its
  change and restored if the change is reactivated (system-driven only).
- Colours: orchestrator purple `#8c7fd1`, change master teal; gold stays the selection/accent colour.
- Non-OpenSpec folders get the orchestrator too. Shown only when the workspace is expanded.
- No migration of old orchestrator sessions: the user's sessions are deleted (workspaces kept) after landing, with a backup.

## Steps

1. Engine: one lead per workspace (`orchestratorOf(scope)`, get-or-create, per-key lock) and per change (`changeMaster()`,
   renamed from the runner's `orchestrator()`); a route to open/materialize each.
2. Engine: `archive()` / `remove()` refuse leads; bulk archive and `archive_sessions` skip them; a change master follows its
   change's archive state.
3. Engine: prompts (orchestrator, change master), the `message_change_master` and `message_orchestrator` tools (get-or-create),
   leads visible to each other in the roster, one-way wake.
4. Desktop: virtual rows in the rail, `ChangeMasterCard`, no `+ orchestrator` menu entries, "+ New change…" prefills the
   orchestrator, every active change gets its group.
5. Desktop: colours, header badges, hide archive/delete for leads, Clear.
6. Rename sweep and tests; check in the browser and the Electron window.
7. Land, archive this folder, then clean the user's sessions (backup first, app closed).

## Done when

- A workspace with no sessions shows an Orchestrator row; every active change shows a Change master row; the first message
  creates the real session in place, no duplicates.
- Leads cannot be deleted or archived by the user; they can be cleared.
- "Apply X" to the orchestrator starts Apply through X's change master; "make a change Y" creates Y and delegates to its
  change master; a change master asked about another change hands it to the orchestrator.
- `npm run verify` is green; the Electron window shows the rail and colours as designed.
