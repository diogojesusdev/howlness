# ADR-0103: Show today's spend, hourly rate and quota for the active backend only

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** The user's requests in the session of 2026-12-30: "the cost shown should be for the active backend only, not a
  total aggregate from all backends. also, the 100% used is for copilot. Only should show if the active backend is
  copilot" and "next to the cost, show a hourly rate (X$/hour) with the average of that day"; ADR-0073 and ADR-0101,
  which this supersedes; ADR-0099.

## Context

`daily-spend.json` held one all-backend total for the local day, and the top bar showed that total under the app's
name. Alongside it the Copilot plan's `(N% used)` showed on every backend, with a Copilot mark on the others, so a
Copilot quota could read as the active backend's figure. The user asked for the cost and the rate to follow the
active backend, and for the quota to appear only on Copilot.

## Decision

- The daily ledger stores each backend's dollars and credits under the day (`byBackend`), while keeping the
  all-backend totals at the top level of `daily-spend.json` so an older engine still reads the file. A file written
  before per-backend totals is still read as today's total; on startup its same-day total is attributed once to the
  backend active at that moment and written back with `byBackend`. Spend is recorded under the backend that reported
  it (Copilot credits under `copilot`).
- The app state and the `today-spend` event carry both `todaySpend` (all backends, unchanged) and
  `todaySpendByBackend`. The top bar shows `$X today` for the active backend only, on the line beside it, and hides it
  when that backend has spent nothing today (the same rule as before). Its tooltip names the backend.
- Next to the cost the top bar shows the day's average hourly rate, `$Y/hour`: the active backend's spend so far
  divided by the hours elapsed since local midnight, never fewer than the first hour. It is hidden with the cost when
  there is no spend, and hidden in windows 1200px wide or narrower (the cost stays). The tooltip gives the spend, the
  elapsed time and the averaging window. Credits count at ADR-0099's rate.
- The `(N% used)` quota shows only while Copilot is the active backend. Its position beside the backend, the narrow
  behavior (the word `used` drops), the warning thresholds and the tooltip with exact figures and reset date stay as
  ADR-0073 decided.

## Why / alternatives considered

The user made both display decisions: the figures describe one backend, so showing another backend's spend or quota
next to the active backend misreads them as its own. Averaging over the elapsed day (with the first hour as the
shortest window) keeps a true average of today's time once the day is underway, without showing an absurd rate a
minute after midnight; a flat 24-hour average would understate the day's pace early on, and a rolling window would no
longer be "the average of that day". A timestamped per-minute ledger would give a finer rate but the daily totals
keep the file small (ADR-0101). Keeping the quota on every backend was ADR-0073's choice and is now reversed by the
user's decision.

## Consequences

- The top bar's cost, rate and Copilot quota describe the active backend only; switching backends switches all three.
- A same-day total saved before the upgrade is attributed to whichever backend was active at the first start after it
  and stays there if the user switches backends that day; earlier days are not reattributed.
- An engine that does not send `todaySpendByBackend` shows no top-bar cost until it is updated. The all-backend
  `todaySpend` stays on the wire for other views.
- The rate is spend divided by elapsed time, not a prediction; changing the one-hour minimum, the hiding width or
  bringing the quota back to other backends needs a new decision.
