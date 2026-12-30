# ADR-0074: Each change has its own checkout of the specs repo

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** user request in conversation (2026-12-28); the OpenSpec walkthrough of 2026-12-28; ADR-0021, ADR-0034,
  ADR-0109, ADR-0064, ADR-0072; `apps/engine/src/features/openspec/homes.ts`, `detect.ts`, `runner.ts`

## Context

Every stage of every change ran in the workspace's one specs folder. Two changes in a row or side by side shared its
branch and its uncommitted files: in the walkthrough one change's Apply was about to commit nine files of another,
archived one, and the Open PR stage had started to cut worktrees of its own to get around it.

## Decision

- A change created in howlness gets **its own git worktree of the specs repo**, on `feat/<change>`, at
  `<dataDir>/worktrees/<scopeId>/openspec-<change>`. Its Change Master and all its stages start there.
- **The place is derived, not stored.** `ChangeHomes` finds it on disk, and every read of a change (lists, details, repos,
  files the UI opens) asks for the folder that holds it now. An archived copy in the workspace's folder wins over an
  open one in a worktree.
- A change stays in the workspace's folder when it was already there, or when a worktree is not possible: no git, or an
  `openspec/` that was never committed.
- **Every code stage gets the change's own code worktrees**, not only Apply.
- The Change Master is told where the change lives and that it can run beside others. Every session of a change is told to
  add its files by path, never `git add -A`.

## Why / alternatives considered

- **Telling agents to add only their files** alone was not enough: the branch of the folder is shared as well.
- **Moving changes that already sit in the workspace's folder** was not chosen: their files may be uncommitted.

## Consequences

- Picking a change with its own checkout never switches the workspace's branch; ADR-0021's checkout still applies to a
  change in the workspace's folder, and so does the shared-folder note of ADR-0034.
- The workspace's folder has a change's files only after its pull request is merged and pulled. Code that reads a change must
  go through `changeRoot` / `rootOf`, never through `scope.path`.
- Worktrees are not removed by howlness, except one whose change never started and that git says is clean.
