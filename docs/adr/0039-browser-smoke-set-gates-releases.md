# ADR-0039: A small browser smoke set blocks releases; the full browser suite runs by hand

- **Status:** Accepted
- **Date:** 2026-12-22
- **Sources:** `.github/workflows/release.yml`; `.github/workflows/e2e.yml`; `e2e/smoke.spec.ts`; `docs/DISTRIBUTION.md` › Publishing; the CI run history read on 2026-12-22

## Context

The Playwright suite (132 tests, three Windows shards) ran on every push and pull request with `continue-on-error`, so
it gated nothing. Every finished run in the history had a failed shard. The failures were mostly pixel and size checks
that a UI change had moved, tests that depended on what an earlier test had left in the shared engine, and timing on
slow runners. A check that is always red tells nobody anything, and real app bugs were hidden among the noise.

## Decision

- **`e2e/smoke.spec.ts` is the browser check that counts.** It runs as the `smoke` job of `release.yml`, and `publish`
  waits for it: a red smoke test means no release.
- It holds about a dozen tests, one per main flow. No pixel, size, position or style checks, no fixed sleeps, no
  retries. Each test makes its own workspace, so none depends on another.
- A smoke test that fails once in a while is fixed or removed, not retried.
- **The rest of the suite runs only when asked** (`e2e.yml`, `workflow_dispatch`). It gates nothing, and that includes
  the desktop window tests.
- Pixel checks are not added back to any browser test.

## Why / alternatives considered

The user asked for no flaky tests and accepted weaker checks on the remote for it. Rejected: turning the browser tests
off altogether (nothing would check that a released build can be used); keeping all of them and retrying (slow, and a
retry hides the fault); fixing all 132 first (the suite would stay red for as long as that took, and pixel checks would
keep breaking with each UI change).

## Consequences

- Most browser tests no longer run on their own, so they can go stale. Run `e2e` from the Actions tab, or
  `npm run test:e2e` locally, after a large UI change.
- A change to a main flow's labels or behaviour updates the smoke test in the same change. Landing does not run browser
  tests, so otherwise it shows only after a push, as a release that did not happen. `npm run test:e2e -- smoke.spec`
  runs the set locally.
- Layout is checked by looking at it (the `howlness-ui` skill), not by a test.
- A new test joins the smoke set only for a main flow that has none.
