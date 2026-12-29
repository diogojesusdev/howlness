# ADR-0078: A pull request's checks are the latest run of each job, not every row GitHub lists

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** the reported pull request whose Checks tab listed a failed and a cancelled row beside their passing re-runs while its Overview showed six passing checks; `apps/engine/src/github.ts` (`currentChecks`)

## Context

GitHub lists the check runs of every workflow run on a head, including the runs a newer run superseded. A head that was
re-run once lists each job twice: the stale failure (or cancellation) and the passing re-run. The `statusCheckRollup`
that `gh pr view` returns, and its aggregate state, keep both. Howlness counted every row, so the same pull request read
"2 failing" in howlness while GitHub's Overview showed six passing checks.

## Decision

Every read of a pull request (the branch lookup, the hover card, the check list of a report and of a review) counts and lists
only the current checks. Two Actions jobs are one check when they share the workflow name, the job name and, read from the
run itself (`repos/{repo}/actions/runs/{id}`), the workflow id and the event. The later one is the one with the greater run
id, then the greater job id; never the order of the rows, their status or when they finished (an older run may finish last).
A latest run that failed or is pending stays failed or pending.

Rows that cannot be placed are kept as GitHub lists them: a legacy commit status, another app's check, a row without a
readable Actions link, and any run whose description could not be read. A failure is never hidden by guessing.

## Why / alternatives considered

- Counting every row was the bug.
- `gh pr checks` and GraphQL's aggregate state were not used: both report the historical failure for this head.
- Grouping on the rollup alone (workflow name and job name) would merge a push run with a pull request run of one workflow, and
  would hide a real failure of one of them. The run's workflow id and event come from one lookup per run, made only when a
  job is listed twice, and kept for the life of the engine since a run never changes them.

## Consequences

- A head without repeated jobs costs no extra call. A repeated job costs one read per run (at most 20), then none.
- When GitHub cannot be asked about a run, the stale rows stay and the counts are as before this decision.
- A new source of check rows (another host, another app) must go through `currentChecks` before it is counted or listed.
