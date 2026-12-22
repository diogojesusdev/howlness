# ADR-0030: Names and controls are sentence case in the reading face, on one type scale

- **Status:** Accepted
- **Date:** 2026-12-22
- **Sources:** the user's request of 2026-12-21 (a UI audit showing "now" against "proposed") and their answer to it on the same day: "fix and apply ALL suggestions in your report without breaking features and without making the design worse, while also ensuring that in the future agents are more likely to not break these rules".

## Context

Capitals and the code font marked headings, tabs, labels and buttons, next to 40 font sizes between 9 and 18 px. Everything
looked equally important, and small text could not be made larger.

## Decision

- Only the HOWLNESS wordmark is set in capitals with spaced letters.
- `--mono` is for code, paths, branches, commands, ids and aligned numbers. Everything else is `--sans`.
- Font sizes are the `--type-*` tokens: page 18, section 15, control 13, hint 12, code 12, micro 11. They and the control heights
  follow the text size the user picks in Settings → App. `--type-figure` is for step names in a drawing laid out in px.

## Why / alternatives considered

The audit named capitals and the code font as part of howlness's character and asked the user before dropping them; they
accepted. Rejected: keeping capitals for section labels only, which leaves the choice open on every new screen.

## Consequences

`theme/typeRules.test.ts` and `theme/tokens.test.ts` refuse capitals, spaced letters and px sizes. Bringing capitals back is the
user's decision.
