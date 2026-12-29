# ADR-0021: The OpenSpec top bar picks the change and checks out its branch

- **Status:** Superseded by ADR-0082
- **Date:** 2026-12-21
- **Sources:** the user's request and answers in the session of 2026-12-21: an OpenSpec workspace's top bar
  "should not only allow to change branch, but also allow to change 'openspec cahnge'"; picking another change
  should "Switch the change AND check out that change's branch if it has one"; active and archived changes are
  listed together and "picking an archived one switches the view only and never checks out a branch"; when the
  branch is missing or git refuses, "attempt the branch checkout the way the branch picker does — if git refuses or
  the branch doesn't exist, start that same sort-it-out session".

## Context

An OpenSpec workspace's top bar showed the workspace name, its `openspec` tag, the branch picker and `+ New change…`,
but no way to pick another change. Another change could only be picked from its group in the rail, and that only
switched the OpenSpec view: the workspace checkout kept whatever branch it was on. A change has a branch of its own
(`clarify.md`'s `Branch:`, else `feat/<change>`), which is the branch the user expects the checkout to be on while
working on that change.

## Decision

The top bar of an OpenSpec workspace carries a change picker next to the branch picker (before `New change…`),
showing the change the OpenSpec views show (or `No change`). Its list holds the workspace's active changes and then
its archived ones (marked `archived`), with a filter.

Picking a change switches the OpenSpec view to it. When the picked change is active and its branch differs from the
branch the workspace checkout is on, the picker attempts the same checkout the branch picker runs
(`POST /api/scopes/:id/git/checkout`): on success it toasts the new branch and refreshes git and the overview; on a
git refusal, or a branch the checkout does not have, the engine starts the same sort-it-out session as a refused
branch switch and the picker opens it. The checkout route takes `startSessionOnInvalid: true` from this caller so a
missing branch becomes that session instead of a 400 (the branch picker only ever offers existing branches, so its
requests keep the 400 for a bad name).

Picking an archived change switches the OpenSpec view only and never runs a checkout. Picking the change already
picked, or an active change whose branch is already the checkout's current branch, changes nothing more.

## Why / alternatives considered

The user chose this behaviour when asked: matching the branch picker (view switch plus branch checkout, with the
session fallback when git cannot switch) keeps the checkout on the picked change's branch and reuses the machinery
already there for branch trouble. A view-only picker (like clicking the rail's change group) was rejected because
the checkout would silently stay on another change's branch; refusing a missing branch with an error instead of a
session was rejected because creating or tracking such a branch needs the same conversation the branch picker
already offers.

## Consequences

- Switching a change in the top bar may move the workspace checkout to another branch, or start a session when git
  refuses or the branch does not exist yet (for example a `feat/<change>` branch no one created).
- Picking an archived change changes only what the OpenSpec views show; a later request to check out an archived
  change's branch would reverse this decision.
- The checkout route's optional `startSessionOnInvalid` flag is part of the behaviour this picker depends on.
