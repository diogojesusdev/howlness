# ADR-0066: A landing retries failed test files once, alone, and reports them as flaky

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** user request of 2026-12-28 (faster landings without weakening quality); `.worktrees/logs` of the last 100
  landings; `scripts/lib/landing-checks.mjs`, `scripts/worktree.mjs`

## Context

17 of the last 100 landings failed and took 26% of the landing time. About 11 of them looked like timing problems on a
busy machine rather than broken changes. `land` already retried a few known messages (`EPERM`, vitest timeouts) by
running the whole suite again next to the other checks, and missed others (`timed out waiting for the engine`, a wait
written by hand in a test). Each miss sent the session back to land again from the start.

Separately, every suite got the same number of workers, often one on a busy machine. That suits CPU-bound unit tests, but
the integration suite mostly waits, so one worker only made it twice as long.

## Decision

- When one to three test files of a vitest suite fail, `land` runs **only those files once more, alone, after the other
  checks ended**, whatever the failure says. Failing again fails the landing.
- A pass on the retry lands, and the files are recorded on the queue entry and shown by `land-status` and
  `land --wait` as `flaky (passed on retry)`. They are defects to fix, not noise.
- More than three failed files or a 15-minute step timeout is final. A failure that names no test file (a type check, an
  error outside any test) is final unless its output is a known machine problem such as `EPERM`.
- Workers are set per suite: integration always gets four (two below four cores), and the CPU-bound suites share the
  free cores, with at least two for the engine unit tests.

## Why / alternatives considered

A retry decided by the error message cannot tell a slow machine from a bug, and an assertion that ran too early looks
like any other. Repeating the file alone does tell them apart in most cases, costs seconds, and removes no test. The
cost is that a real race can pass on the retry; that is why it is reported, and CI runs the full suite without retries
before a release. The browser smoke set stays without retries (ADR-0039).

Rejected: retrying silently (hides defects), running fewer tests, landing several branches at the same time (they
compete for the same cores), and CI as the gate (ADR-0003).

## Consequences

- A change with a really failing test is refused a little later than before, once the other checks have ended.
- Tests in one file run one by one, so the slowest file sets the length of the suite. Split a file that becomes the
  slowest again. The Copilot backend tests depend on their order and stay in one file.
