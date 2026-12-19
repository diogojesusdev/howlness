---
name: howlness-land
description: "Land a finished howlness branch on main through the worktree script. Use when the work is committed, verified and ready to merge."
---

# Land a branch on main

There are no pull requests here. A session merges its own work, and only through the script:

```powershell
node scripts/worktree.mjs land <slug> --wait
```

It rebases onto current `main`, runs the checks your change needs on the **rebased** tree (scoped by what changed, in parallel), moves `main` if nothing else moved meanwhile, and syncs the primary checkout. It does **not** push: landing means `main` moves locally, and `node scripts/worktree.mjs push` is a separate, user-requested step. A refusal — a rebase conflict, local edits in the primary checkout to the same files, a failing check — leaves `main` untouched; `land-status` says what needs attention.

Rules:

- Never `git push` to `main` directly and never `--force`.
- Resolve a conflict in the worktree, then run `land` again. Never overwrite the other side.
- If a check fails after the rebase, fix it or ask. Someone else's change and yours disagree, and that is real information.
- If the primary checkout has changes you did not make, stop: another session is running. Write your work in your own worktree and leave those files alone.
- Did this change a decision? Write or supersede an ADR in `docs/adr/` and update its index before landing.
- Report as `LANDED` or `NOT LANDED` from `land-status`, not from your intent.
