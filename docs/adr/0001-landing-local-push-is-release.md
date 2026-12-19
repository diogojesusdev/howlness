# ADR-0001: Landing moves local `main` only; pushing is a release

- **Status:** Accepted
- **Date:** 2026-12-19 (recorded)
- **Sources:** [`AGENTS.md`](../../AGENTS.md) §5–§6; [`docs/DISTRIBUTION.md`](../DISTRIBUTION.md) › Publishing; `.claude/skills/howlness-land/SKILL.md`

## Context

howlness has no pull requests: a session merges its finished branch to local `main` itself, through
`node scripts/worktree.mjs land <slug>`. Separately, `.github/workflows/release.yml` runs on every **push** to
`main`: it runs `npm run verify` and, when green and `NPM_PUBLISH` is on, publishes `howlness-app` (and
`howlness-app-copilot`) to npm, tags `vX.Y.Z`, and installed copies update through the launcher within hours.
Landing used to be conflated with shipping; the two had to be separated so a merge is not a release the user did
not ask for.

## Decision

- **Landing is local.** `land` rebases onto `main`, runs the scoped checks, moves local `main`, and syncs the primary
  checkout. It does not push. Landing is mandatory for a session that changed files, and is the only way work reaches
  `main` — never `git push` to `main` by hand, never `--force`.
- **Pushing is a user-requested release.** Only when the user asks for it, run `node scripts/worktree.mjs push` from
  the primary checkout (never a manual push). A push to `origin` is a release: what lands there reaches users'
  machines.
- The app's generated `pre-push` hook refuses force pushes and branch deletions; a push guard does not single out
  `main`, because `land` may not push at all.

## Why / alternatives considered

Because every green push publishes, having `land` push would release whatever happened to be on `main` the moment a
session finished — the landing queue moves often. `land` as a local gate keeps merges cheap and reversible, and the
release decision stays with the user. Rejected: `land` pushing automatically (every merge becomes a release), and
hand-pushing (bypasses the guard and the scoped gate).

## Consequences

- Never push unless the user asks; a request for a fix is not a request to release.
- `docs/**`, `.github/**`, `e2e/**` and `**/*.md` changes are docs-only: the landing runs no checks and the release
  workflow skips them, so a docs landing publishes nothing new on its own.
- One push publishes every commit on `main` since the last push (e.g. two landed branches in one `push`), and the
  version is derived from `package.json` plus the workflow run number, so there is no version bump to make per merge
  (see [ADR-0012](0012-npm-launcher-and-editions.md)).
