# ADR-0003: One session, one worktree; at most three local sessions; `land` is the only gate

- **Status:** Accepted
- **Date:** 2026-12-19 (recorded)
- **Sources:** [`AGENTS.md`](../../AGENTS.md) rules 1, 7, 9 and §§1, 5, 6; `node scripts/worktree.mjs` commands

## Context

Several agent sessions (howlness sessions, Claude Code, other harnesses) work on this repository at the same time on
one developer machine with few cores. Git can only check out one branch per working tree, and `land` runs up to
seven checks in parallel for a branch. Two sessions cannot work in the same tree, and past three local sessions every
check slows several times over, integration tests time out and are retried, and the landing queue backs up.

## Decision

- **One session, one worktree.** The primary checkout is the integration checkout: it stays on `main` and clean.
  Every session works in `.worktrees/<slug>` on branch `howl/<slug>`, created with `node scripts/worktree.mjs add <slug>`
  (which links `.tools` and the shared `node_modules`; `--install` is required when `packages/protocol`,
  `package.json` or `node_modules` change). Scratch files go in `.tmp-<name>/`, never the repo root and never a commit.
- **At most three sessions work on howlness locally at once**, counting every agent on the machine that is editing,
  testing or landing. Before starting, reuse a running session in the same area (or an idle one) rather than opening a
  fourth; remove your worktree and stop your dev server when done.
- **Landing is the gate.** `node scripts/worktree.mjs land <slug> --wait` rebases onto `main`, runs the checks the
  change needs (`scripts/lib/landing-checks.mjs`) in parallel, moves `main` only if it has not moved since the rebase,
  and syncs the primary checkout. It never pushes (see [ADR-0001](0001-landing-local-push-is-release.md)). A conflict is
  resolved in the worktree and landed again; a failing check is fixed or asked about, not papered over.
- **CI runs after the fact.** `.github/workflows/release.yml` runs `npm run verify` on pushes to `main` (docs-only
  pushes excepted) and on pull requests; locally `land` is still the gate before `main` moves. The Playwright e2e suite
  (`e2e.yml`) is informational, does not gate the release, and `land` never runs it.

## Why / alternatives considered

Branches only run in parallel with one checkout each, so a worktree per session is what makes parallel work possible;
the primary checkout has to stay clean so landings can sync it. The concurrency cap and stopping dev servers come
from measured load on this machine: each landing runs up to seven checks at once. Rejected: parallel branches in one
tree (impossible), long-lived feature branches merged by hand (bypasses the scoped checks and the compare-and-swap on
`main`), making CI the gate (it is after the fact; local `land` is the gate).

## Consequences

- `land` accepts a worktree only at `.worktrees/<slug>` under the primary checkout; a harness-created worktree must be
  recreated through `worktree.mjs` to be landable.
- Integration tests need a free port and about 90 s; they boot a real engine with the mock provider (a fake `gh` via
  `HOWLNESS_GH_STUB` in tests, so no test reaches GitHub).
- `main` can be briefly red when a commit was taken mid-flight; `npm run check` tells, and the fix belongs to the
  session that owns the change.
