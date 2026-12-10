# Landing speed, round 2

## Problem
Landing the queue after the first speed-up (see `agents-todo/archived/landing-speed`) showed what is left. Seven
entries took 48–195 s each (run time), waiting 0–290 s in the queue:

- A flaky step was retried only after every other step had finished, adding its full re-run (~35 s) to the wall time.
- `land-status` showed "running rebase" while the entry was really finishing (compare-and-swap, sync, teardown).
- The time outside the checks (rebase, sync, push, teardown) is not recorded, so it cannot be tuned.
- Push to `origin` fails for the detached worker with "unable to get password from user", for every landing.

## Plan
1. Retry a flaky step as soon as it fails, while the other steps carry on.
2. Record rebase, check and finish seconds on each entry; `land-status` shows the phase correctly.
3. Make the push failure message say why.

## Done
- A flake no longer waits for the other steps.
- `land-status` shows the phase and a per-phase breakdown for landed entries.
- `npm run test:unit` passes; this branch lands through the queue.
