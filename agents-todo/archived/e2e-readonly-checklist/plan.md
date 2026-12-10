# e2e-readonly-checklist: plan

## Goal

Make the OpenSpec e2e spec match the product again: commit `9e23649` ("Freeze the OpenSpec checklist and mark
your prompts in the chat") deliberately made the tasks.md checklist read-only, but `e2e/openspec.spec.ts` still
ticked a frozen box and asserted the file changed. `npm run test:e2e` therefore fails on a spec that describes
behaviour the app no longer has.

## What the failure actually is

- `TaskChecklist.svelte`: the box is `<span role="checkbox" aria-disabled="true">` — read-only on purpose, the
  agent ticks its own lines. Playwright treats `aria-disabled="true"` as not-enabled.
- `e2e/openspec.spec.ts:144-149`: clicks that box, expects `1/7`, expects the box to vanish, expects
  `- [x] 1.1 Write a failing test` in `tasks.md`. None of that can happen.
- Proof it is not a regression from today's landings: `9e23649` is an ancestor of `main`, and `git log -S`
  dates the read-only attribute back to it, before the landings.

## Steps

1. Replace the last block of `openspec.spec.ts:107` with assertions for the real contract: the box is visible,
   not enabled, stays unchecked, and `tasks.md` is untouched. Grouping and `0/7` still prove the checklist
   renders the missing tasks.
2. Run the single spec to prove it passes (`-g "Next starts the right stage"`).
3. Land through `node scripts/worktree.mjs land e2e-readonly-checklist --wait`, which runs the full verify
   because the change touches `e2e/`.

## Done means

- `e2e/openspec.spec.ts` passes on `main`, including its retry.
- The test asserts what the panel does; nothing is relaxed to make it pass (no `retries: 0`, no deleted
  assertions about the review gate, the rail card or tasks.md content).

## Left out of scope

- The retry path: a retry reuses the same store and the same engine, so a review session left `working` by
  attempt 1 makes `Next` disabled on attempt 2. The retry cannot pass by design; only attempt 1 can. Fixing
  that needs per-attempt state, which is a bigger change.
- `desktop.spec.ts:74` timing: the shell caps the splash at 20 s and hides the main window until then, so a
  cold start takes ~31 s against a 30 s poll for the page. Flaky, not broken; not touched here.
