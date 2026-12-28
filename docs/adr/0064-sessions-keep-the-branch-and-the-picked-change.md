# ADR-0064: Starting a session never switches the user's branch, and a picked change is never forgotten

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** user decision relayed by the Workspace Master session (2026-12-28); `apps/engine/src/scopes.ts` (`ensureCwd`,
  `ensureWorktree`); `apps/desktop/src/lib/openspec/changePick.ts`; ADR-0021; `docs/UX.md` (OpenSpec top bar)

## Context

`ScopeStore.ensureCwd` ran before every session start (a new session, a stage run, a Workspace Master, a hook or review
session). For a repo workspace it fetched, and when the working tree was clean it ran `git checkout <default branch>`
and `merge --ff-only origin/<default>`. A clean clone that the user had put on a change's branch (ADR-0021) went back
to `main` as soon as any session started. The change lives only on its own branch, so it dropped out of the change list
(changes are read from the checked-out folder), and `pickedChange` then showed the first open change instead, without
touching the saved pick.

## Decision

- `ensureCwd` never switches branches. On a clean tree it fast-forwards the branch that is checked out to its own
  upstream (`merge --ff-only`), and skips a detached HEAD or a branch with no upstream. A first clone, or a missing
  worktree, still lands on the default branch. A dirty tree is left alone and a failed fetch is not fatal.
- `ensureWorktree` cuts the new worktree from `origin/<base>` and no longer requires the clone to be on its default
  branch.
- A saved change pick whose change is not in the checked-out branch's list is kept, not overwritten, and the views
  that show the picked change (the change picker's trigger, the OpenSpec Overview and progress columns) say
  "Waiting for <change>" instead of showing another change. The Source control tab shows the workspace's own repo
  meanwhile. A workspace that never had a pick still shows its first open change.

## Why / alternatives considered

Starting a session is not a request to move the user's checkout; ADR-0021 makes switching branches an explicit action
of the user. Alternatives rejected: leaving the reset and only remembering the pick (the change still disappears while a
session runs); resetting only when the branch has no upstream (no clear rule). Falling back to the first change silently
was rejected because it forgets what the user chose.

## Consequences

- ADR-0021 is not changed: picking a change still checks out its branch; this only stops session starts from undoing it.
- A session started in a clone on a feature branch runs on that branch, by design.
- A pick for a change that was really deleted shows "Waiting for <change>" until another change is picked.
- Stage runs and the Workspace Master read the clone's current branch; worktrees are still cut from `origin/<base>`.
