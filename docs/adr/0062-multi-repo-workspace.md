# ADR-0062: A multi-repo workspace groups repos whose sessions know about and coordinate with each other

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** design session with the user (grill-me, 2026-12-28); `apps/engine/src/multi-repo.ts`

## Context

The user works on systems that span several repos (an aggregator, its UI, the services it calls). Each repo was its own
workspace, and a session in one knew nothing about the others: a PR review in the aggregator did not check the UI and
service contracts unless the user asked. Coordination between sessions (`message_session`, `start_session`, …) was
limited to sessions of the same workspace. The user asked for something like Claude Code projects.

## Decision

- **A multi-repo workspace** is a folder scope owned by the app (under `<data>/multi-repo/<id>`) with a `members` list of
  repo or folder scope ids. It is one row in the rail; its repos are listed under it, indented, and fold with it. The
  member repos stay normal workspaces with their own sessions, worktrees and settings.
- **A repo belongs to at most one** multi-repo workspace. Repos can be added or removed at any time; removing a repo (or
  deleting the multi-repo workspace) turns it back into a normal workspace with its sessions unchanged.
- **A session started on the multi-repo workspace itself is the hub:** it reads every repo and delegates edits to sessions
  in each repo (`start_session` takes a `repo`).
- **Every session in the group is told about the group, automatically:** each prompt carries a `<multi_repo_workspace>`
  block with the repos, their paths and purpose, a rule to check the other repos on its own when a change or review
  crosses a contract, and the shared instructions file.
- **The shared instructions file** (`instructions.md` in the group folder) has a generated block between markers that
  howlness rewrites when the repos change; the user's text outside it is theirs and wins. The UI edits it with an etag,
  and a save over a newer file is refused unless forced.
- **Sessions anywhere in the group can see, message, start, stop, archive and rename each other's sessions** with no
  extra permission, and the coordination limits (how many sessions one can start or message) do not apply inside a
  group. Waiting on and configuring another session work as before.
- **No Workspace Master for a multi-repo workspace**; the member repos keep theirs.
- **OpenSpec stays independent:** a change's repos are not tied to a multi-repo workspace.

## Why / alternatives considered

The user chose a hybrid (one rail entry, members stay real repos) over a single scope spanning several checkouts, which
would have broken worktrees, settings and the OpenSpec repo model. Automatic awareness was chosen over a tool the agent
must remember to call, because the success test is "a PR review in aggregator checks the UI and service contracts without
me asking". One group per repo keeps "which other repos does this session know about" unambiguous. A group-level master
was rejected as one more lead to manage; the hub session covers it.

## Consequences

- The limit bypass is decided per calling session, not per target: a session in a group can message or start sessions
  outside its group without the coordination limits. Tightening this needs the target known at claim time.
- The hub folder is not a git repo, so git features (branches, PRs, worktrees) do not apply to hub sessions.
- Only the auto block of the instructions file is rewritten by howlness; anything the user writes is never touched.
- The name "Multi-repo workspace" is a working name; renaming it is a copy change only.
