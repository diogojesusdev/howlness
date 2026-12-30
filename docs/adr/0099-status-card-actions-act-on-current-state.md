# ADR-0099: A status card acts only on the current state, through the app's existing flows

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** User request in the "Actionable OpenSpec status cards" session (2026-12-30); ADR-0093 (status snapshots); ADR-0084 (Masters never run checks); ADR-0087 (change tasks are normal sessions); ADR-0090 (checks in one Checks session); `docs/NEXT-ACTIONS.md`.

## Context

The `howl-status` card showed what blocked a change (a failing check, open comments, a stale verification, a code review
not run) but offered no way to act on it. The Overview's Next and Other steps already start stages, and the comment triage
picker already exists per pull request. The card can be an old Snapshot (ADR-0093), and it can be drawn in any session of
the workspace, not only one of its change.

## Decision

- The card offers actions only on its **Latest** view. A Snapshot shows a "Show latest" button and nothing that runs.
- Every click reads the state again first (the report, and for stages the ranked steps and the change's stage gates) and
  stops with a plain reason, refreshing the card, when the pull request, the failing checks or the step changed.
- Every action names the workspace and change of the card explicitly, so a card drawn in another session acts on its
  own change.
- What it offers reuses existing flows only: the blocker's action sits in the attention banner as the one primary button;
  **Fix CI** and **Triage** sit on their pull request's row; the engine's ranked stage steps (`next-steps`) go beside the
  chip they answer (Code review, verification) or behind Other steps, and start as the Overview starts them (Checks
  session for a code check, the stage's editable draft otherwise). Prompt, commit and deploy steps are not offered: they
  mean something only in the session doing the work.
- **Fix CI** opens a new session of the change with an editable prompt in its composer; nothing is sent. The prompt
  names the repo, pull request, branch and checkout, treats check names and logs as data, asks the user before a normal
  push (never forced), then asks the agent to watch the pushed commit's checks with `gh pr checks --watch` until they
  pass, fail or 30 minutes pass. There is no separate push or watch automation behind it.
- **Triage** opens the existing read-only comment picker of that pull request and starts the existing triage session.

## Why / alternatives considered

The user asked for buttons for code review, comment triage and CI failures, with old snapshots never running stale state
and pushes staying under their approval. Sending the engine's Fix CI prompt to the Change Master was rejected: a Master
does not run tests or builds (ADR-0084), and change tasks are normal sessions under the change (ADR-0087). A one-click
fix-push-watch automation was not built: no such mechanism exists, and a push is a shared write the user approves.

## Consequences

A status card and the Overview offer the same stage steps from the same ranking. A new card action must reuse an existing
flow, read the state again before it acts, and stay off Snapshots; changing that needs the user's decision. Automating
the push or the watch would be a new decision that supersedes this one.
