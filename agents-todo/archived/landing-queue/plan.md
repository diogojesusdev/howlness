# Landing queue and integration checkout

## Goal

`node scripts/worktree.mjs land <slug>` stops blocking sessions. A session enqueues its branch and continues. One worker
lands queued branches in order, retries what can be retried, and reports what needs a person.

## Why

On the last session, five landing attempts took about 15 minutes of verification, and four failed for reasons the
system could have handled: a dirty primary checkout, a fast-forward refused because `main` moved during verify,
an environmental `EPERM` flake, and a real conflict.

## Design

- **Queue file** `.worktrees/landing-queue.json`: entries `{slug, branch, status, reason, at}`. Statuses:
  `queued`, `running`, `landed`, `failed`, `needs-attention`.
- **Lock** `.worktrees/landing.lock`, a directory created atomically. The holder's pid is written inside. A lock whose
  pid is gone is stale and is taken over.
- **`land <slug>`** enqueues the branch. If the lock is free, this process becomes the worker and drains the queue.
  If it is held, the command prints the queue position and exits 0. `--wait` blocks until this entry is terminal.
- **Per entry**, in the branch's worktree:
  1. Rebase onto current `main`. On conflict: abort the rebase, mark `needs-attention`, move on.
  2. Verify the rebased tree, scoped to the changed paths (docs-only: none; `apps/desktop` only: desktop checks;
     `apps/engine` only: engine checks; shared paths: full verify). One retry if the failure output mentions `EPERM`.
  3. Advance `main` with a compare-and-swap `update-ref`, so a `main` that moved during the checks is caught.
     (Implementation note: no integration checkout was needed; `update-ref` does not touch any working tree.)
  4. Sync the primary checkout with a two-tree `read-tree -m -u`, which refuses if local edits overlap. Refuse
     before moving `main` when the primary checkout has edits to the same files.
  5. Push to `origin` if it exists, then tear down the branch worktree.
- **Integration checkout** `.worktrees/_integration`, detached at `main`, never edited by hand.
- **`land-status`** prints the queue.
- Re-running `land <slug>` on a `needs-attention` entry re-enqueues it.

## Done when

- Two `land` calls at once: one runs, the other is queued and then lands without being re-run.
- A branch that conflicts is marked `needs-attention` and does not stop the queue.
- The primary checkout can have untracked or unrelated changes without blocking a landing.
- `land --wait` returns the final status.

## Not in scope

- Notifying the owning Claude session directly. The script can only write status; sessions read it with `land-status`.
- Parallel verification across entries. Only one verify runs at a time.
- The OneDrive `EPERM` root cause. The single retry only hides the symptom.
