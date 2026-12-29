# ADR-0086: OpenSpec sessions run prepared check stages, scope in `notes`, and suggest the next check as a typed step

- **Status:** Accepted (point 4 and the merged "Code Review" check: superseded by ADR-0088)
- **Date:** 2026-12-29
- **Sources:** the user's report about the Change Master session `26937d4c` (sprint-127452); ADR-0080, ADR-0084; `docs/NEXT-ACTIONS.md`; `apps/engine/src/features/openspec/prompt.ts` (`CHECK_DELEGATION`, `NEXT_CHECKS`), `next-candidates.ts`, `packages/protocol/src/next-actions.ts`

## Context

Asked "did you already run a code review on the new changes only?", a Change Master wanted a scoped review. The typed
stage actions had no way to say "only these changes", so it emitted a `send_prompt` button; the click sent the request
back to the Change Master, which read a review as read-only work, loaded the `code-review` skill and reviewed by hand
instead of starting the prepared Code review stage. It then offered no next steps although E2E Validation, Code review
and SonarQube had never run.

## Decision

1. In an OpenSpec workspace a review, quality, E2E, SonarQube or other check is the workspace's prepared stage. A Change
   Master (and a Workspace Master, through its Change Master) delegates it with `openspec_run_stage`, narrow or scoped
   requests included, and never reviews or checks inline or through the `code-review`/`pr-review` skills.
2. A scope travels in `notes`. Every typed stage next step (`openspec_stage` and the stage kinds, not
   `openspec_next_stage`) takes `notes` (max 2000). A click opens the stage draft with the notes prefilled
   (`runner.preview` appends them as `start` does).
3. Follow-up checks are suggested as typed `openspec_*` steps, never `send_prompt` or `run_check`. After Apply, Update
   change or any check finishes, `nextStepCandidates` boosts the checks still `never` or `stale` (E2E Validation after
   Code review). Fresh checks stay out. Checks are still offered, never started unsolicited (`APPLY_NEEDS_THE_USER`).
4. `openspec_run_stage` matches real stage names, so "Code Review" (the merged check of the status) starts the
   review-only stage "Code review". Prompts tell the model to start "Code quality" and "Code review" by name.

## Why / alternatives considered

The loophole was the missing scope field plus a prompt that defined delegation by mutation; fixing both removes the
reason to fall back to `send_prompt`. Rejected: a regex block on `send_prompt` (false positives on plain Q&A, brittle);
making the tool accept the merged name (notes would reach only the first of the two sessions).

## Consequences

- Behaviour of the real model is steered by prompts and ranking, not enforced; ADR-0084 holds the runtime guards.
- A new check kind needs a stage (`check: true`), not a prompt.
- Running the merged check with notes needs its own change to the runner's check queue.
