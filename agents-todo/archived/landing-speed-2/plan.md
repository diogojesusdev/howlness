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

## Findings (7 landings through the new queue, 3 sessions queuing at once)
| Entry | Wait | Run | Slowest step |
|---|---|---|---|
| orchestrator-ui (desktop+engine) | 0 s | 48 s | unit 38 s |
| add-repo-picker | 21 s | 195 s | integration 130 s (+ unit retry after a flake, 36 s) |
| default-sonnet-high | 216 s | 183 s | integration 79 s |
| editable-artifacts | 288 s | 125 s | svelte-check 97 s |
| inter-session | 52 s | 116 s | integration 91 s |
| copilot-credits | 68 s | 113 s | integration 87 s |

Before: ~380 s idle (10–40× under load) per entry, serial. Now the checks take 40–130 s. Run time still exceeds the
slowest step by 30–100 s; round 2 records where that goes (rebase, push, cleanup). Cleanup failed once with EPERM
(Windows held a file in the removed worktree).

## Done
- A flake no longer waits for the other steps.
- `land-status` shows the phase and a per-phase breakdown for landed entries.
- `npm run test:unit` passes; this branch lands through the queue.
