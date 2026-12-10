# Harden the land queue and scope verification

## Goal

Make `node scripts/worktree.mjs land` safe under concurrent sessions, and stop running the full verify for every small change.

## Why

- Verify takes about two minutes and runs between rebase and fast-forward. Another session landing in that window makes the fast-forward fail, which throws away the verify.
- Every change runs the full verify, including engine integration tests, even when it only touches the desktop UI.
- Worktrees share the primary checkout's `node_modules` by junction. A change to `packages/protocol` or `package.json` can be verified against the wrong copy, and `land` does not detect it.

## Steps

1. **Land lock.** Take a lock file around rebase → verify → fast-forward, so a second session waits instead of failing late. Show the holder in `worktree list`.
2. **Dependency guard.** Refuse to land a branch that changes `package*.json` or `packages/protocol` unless its worktree was created with `--install`. Explain the refusal in the message.
3. **Scoped verify.** Map changed paths to checks:
   - `docs/**` only: no checks.
   - `apps/desktop` only: svelte-check and UI unit tests.
   - `apps/engine` only: engine typecheck, unit and integration tests.
   - `packages/protocol`, `package*.json`, `scripts/`: full `npm run verify`.
   Keep `npm run verify` as the manual full check.
4. **CI backstop.** Commit `.github/workflows/release.yml` (currently untracked) only after confirming with the user, since merging to `main` then triggers a publish. Update the "No CI" line in `AGENTS.md` once it is committed.

## Done when

- Two sessions landing at the same time both succeed, one after the other, with no lost verify.
- A `packages/protocol` change without `--install` is refused by `land`.
- A docs-only change lands without running the engine tests.
- `npm run verify` still passes on `main` after the change.

## Not verified yet

- Real verify duration on this machine.
- Whether `HOWLNESS_USER_DATA` lifts the one-Electron-window limit (out of scope here).
- Whether the repo under OneDrive syncs `.git` or `.worktrees` (out of scope here).

## Outcome (closed 2026-12-10)

- **Land lock** and **scoped verify**: delivered by the landing queue (`agents-todo/archived/landing-queue/`), with a
  compare-and-swap move of `main` instead of a fast-forward.
- **Dependency guard**: `land` marks a branch `needs-attention` when it changes `packages/` or a `package*.json`
  while its `node_modules` is linked to the primary checkout. `node scripts/worktree.mjs install <slug>` swaps the
  links for a real install without writing through them.
- **CI backstop**: `.github/workflows/release.yml` is on `main`; the "No CI" line in `AGENTS.md` now describes it.
- **Found while closing**: a worker killed mid-landing left its entry `running` forever, and `land` refused to
  requeue it. The next worker now requeues such entries.
