# ADR-0055: The Copilot plan's monthly usage shows in the top bar, as the share used

- **Status:** Superseded by ADR-0073
- **Date:** 2026-12-28
- **Sources:** the user's request and answers in the session of 2026-12-28 ("show somewhere always visible the user plan
  usage, so that user knows how much of its budget it has already used"; move it, do not keep both; say "used");
  `docs/COPILOT-BACKEND.md` (Monthly quota); ADR-0036.

## Context

The engine already read the Copilot account's monthly premium quota (`copilot/quota.ts`) and the composer of a Copilot
session showed it above the context line as "Quota N% left". It was only on screen inside a Copilot chat, so on every
other page (a workspace without an open session, PR reviews, Settings) the user could not see how much was left.

## Decision

- The top bar shows the quota on every page, on its right among the status text (after Mock provider and Engine
  offline, before "N running"): the Copilot mark, `Copilot N% used` and a thin bar filled to the share used. Its tooltip
  has the exact figures and the reset date.
- It reads as the share used, not the share left. It still turns warning at 25% left and danger at 10% left.
- It shows whenever the engine has a figure (the Copilot CLI is signed in and `gh` can read the quota), whatever the
  app's backend; it is hidden on an unlimited plan or when the figure cannot be read.
- The composer no longer shows it: one place, not the same number twice.
- In a narrow window the word `Copilot` and the bar drop first; the percentage stays.

## Why / alternatives considered

The user wants to know at a glance, anywhere in the app, how much of the plan is spent. Keeping the composer line as
well was offered and declined. "N% left" (the old wording) was offered and the user chose "used".

## Consequences

ADR-0036's right side of the top bar gains one more quiet status item; it is status, not a button. Changing the
wording back to "left", or showing it only for the Copilot backend, needs the user's decision.
