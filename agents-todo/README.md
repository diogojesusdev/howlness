# agents-todo

The queue of features for agent sessions to implement.

## Convention

- **One folder per feature**, named with lower-case words and dashes, e.g. `harden-land-queue/`.
- Each feature folder contains:
  - **one spec/plan file, `plan.md`**: the goal, the steps, and what "done" means.
  - **any other supporting material** the agent finds useful (notes, fixtures, scratch findings). Keep it small.
- **Pick up work:** take a folder that is not in `archived/`, start a worktree for it (`node scripts/worktree.mjs add <slug>`), and implement `plan.md`.
- **Finish work:** once the feature has landed on `main`, move its whole folder to `agents-todo/archived/` in the same change.
- `archived/` holds finished features only. Do not put active work there.
