# ADR-0008: Sessions with no workspace run in an internal scratch scope shown as their own section

- **Status:** Accepted
- **Date:** 2026-12-13
- **Sources:** `docs/PLAN.md` §13 N1–N3 (decided with the user, 2026-12-13)

## Context

A user sometimes needs a session with no repo or folder (asking a question, brainstorming a hook, a quick task in
the app's own private folder). Anything and everything in howlness — artifacts, My Notes, agent memory, terminals,
cost, retro — is keyed by a scope id, so a session still needs a scope to belong to. Workspaces were previously the
only scopes the rail showed, and an install could already have a folder scope named "Scratch".

## Decision

- **One real `Scope`** for the app's own private folder (`paths.scratch()`, `<dataDir>/scratch`), marked `internal`
  on every read from its path. It is never a workspace the user sees or picks, and it never gets a Workspace Master
  (the route and `ensureWorkspaceMaster` refuse with 409).
- **The rail shows its sessions as one section of their own**, titled **No workspace**, dashed and muted: the
  sessions with the usual rows, their archived ones and PR reviews, search and its own collapse state — and none of a
  workspace row's parts (lead card, change picker, totals, drag, rename).
- **No migration:** the scope is recognised by its path, so an install whose `scopes.json` already holds "Scratch"
  drops its workspace tree from the list and its sessions (a Workspace Master one included) appear in the new section.

## Why / alternatives considered

Reusing a scope keeps every scope-keyed feature (artifacts, notes, memory, cost) working without a parallel
"no-scope" code path. Hiding the scope behind a rail section keeps "no workspace" from looking like a repo of its own,
and refusing a Workspace Master avoids a delegation surface with nothing to look after. Rejected: storing no-workspace
sessions outside a scope (breaks scope-keyed stores); a visible "Scratch" workspace (the user's ask was a section,
not a fake folder); migrating existing Scratch data (unnecessary when the path is the identity).

## Consequences

- The internal scope is one per app data folder; its sessions keep working across features keyed by scope id.
- The section is part of the rail, not a workspace row: it has no `···` scope menu, no rename/remove, and its
  controls are the section's own (caret, name, count, its `+`).
- Deleting/archiving the section's sessions follows the ordinary session rules; the scope itself is app-owned.
