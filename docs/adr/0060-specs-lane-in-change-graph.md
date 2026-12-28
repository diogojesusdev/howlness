# ADR-0060: The change graph shows the OpenSpec store's pull request as a Specs lane, always on top

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** `docs/OPENSPEC-DESIGN.md` §4.18; `docs/UX.md` (the "Specs lane" rule); ADR-0037 (the overview is the graph);
  the user's request in the session that added it ("let's add a specs lane, but also with CI (no environments though).
  but show it in a special way diff. from code repos. maybe diff background color and always on top")

## Context

The change graph drew one lane per code repo (Commit, Push, PR, CI, Merge, plus Link and the Local and K8s rows). The
OpenSpec store's own pull request, which carries the change files, had no such cue: only a small GitHub icon in the
header opened it, and nothing said whether the change files were committed, pushed, in review, green or merged.

## Decision

- The graph draws a **Specs lane** for the store repo, **always the first (top) lane**, with the steps
  Commit → Push → PR → CI → Merge. It has no Link pill and no Local or K8s rows.
- It looks different from code lanes: a dashed band with a solid left edge, a tinted background, the trunk's hue and a
  head reading "Specs · <repo> · <branch>" with a file icon.
- Its steps use the same states, tooltips and detail panels as a code lane's, so a user reads it the same way.
- When the store is also one of the change's target repos (`self`: a plain OpenSpec root inside a code repo) no second
  lane is drawn; the code lane carries the specs steps.
- It also shows on an archived change (read-only, PR only) and when the store has no pull request yet (steps still to do).
- The header GitHub icon that opened the store's PR is **removed**; the lane's PR step replaces it.
- The engine adds `ChangeReport.specs` (additive). Flags, headline and report text are unchanged, so the store never
  becomes a blocker of its own.

## Why / alternatives considered

The user asked for the same visual cue as a code repo, with CI but no environments, shown in a distinct way and always
on top. Keeping the header icon as well was rejected as a second, weaker way to say the same thing. Folding the store
into the code lanes was rejected because it is not a code repo: it has no worktree link or environments.

## Consequences

- Any future lane-ordering or lane-count logic must treat `kind: 'specs'` as lane 0 and skip Link and environment rows
  for it.
- The specs lane shares the Open PR stage action with code lanes (an existing limit, not changed here); the Sync
  "Waits for…" text does not mention it.
- Making the store's PR a blocker of the change (a flag) is a separate decision, not taken here.
