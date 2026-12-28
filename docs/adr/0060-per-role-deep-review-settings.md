# ADR-0060: A deep review can use its own settings for each of its three sessions

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** the user's request (2026-12-28): "on the deep PR review let's allow the user to select the same model for all 3 roles or allow it to change a different configuration for each role (2 reviewers, 1 judge reviewer)"; `apps/desktop/src/lib/components/review/StartReview.svelte`, `apps/engine/src/reviews.ts`

## Context

A deep review starts three sessions: Reviewer A, Reviewer B and the Judge. They all ran with the one agent, model, effort and context chosen in the "Review with AI" popover, so the judge could not be a stronger model than the reviewers, nor the two reviewers different models.

## Decision

- **Deep has two modes in the popover:** "Same for all" (the default, as before) and "Per role", which shows agent, model, effort and (on Copilot) context for Reviewer A, Reviewer B and the Judge. Standard review is unchanged.
- **`ReviewConfiguration.roles` is optional** and holds a partial setting for `a`, `b` and `judge`. A role field that is missing falls back to the shared one, so a run without `roles` behaves exactly as before.
- **The backend stays one per review.** A role cannot set `backend` (the engine answers 400): the sessions share one clone and one provider choice.
- **The run keeps the whole configuration, `roles` included.** Re-checks and the quick button are single-session runs and ignore `roles`.
- **The mode is remembered with the last run:** the popover opens on "Per role" when the last deep run used it, and each role starts from that run's settings, then from the shared ones.

## Why / alternatives considered

A fixed "judge uses the strongest model" rule was rejected: which model is best differs per user and provider. Per-role settings only as a hidden option in settings was rejected because the choice belongs to the moment the review starts.

## Consequences

- A deep review can mix models, so its cost and time depend on each role's pick.
- The popover is taller in "Per role" mode; its footer stays in view while the settings scroll.
- Adding a role to the deep review means adding it to `ReviewRole` and to the popover's role list.
