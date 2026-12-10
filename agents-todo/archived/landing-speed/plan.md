# Faster landing

## Problem
`land` queues every branch behind a full `npm run verify` (typecheck, svelte-check, unit, integration), run again
after the session already ran it. Under load a step that takes seconds by hand takes minutes, integration flakes
("engine did not become ready"), a flake fails the whole entry, and a closed session kills the worker mid-run.
Four queued entries meant 20+ minutes. The queue also shows no progress while a step runs.

## Plan
1. Measure each step and decide what the gate must keep.
2. Smaller mandatory gate: the quick checks always (typecheck, svelte-check, unit); integration only when the
   change touches engine code or shared packages that integration exercises. Docs, desktop-only and script-only
   changes skip it. Full verify stays available by hand and in CI on `main`.
3. Visible progress: stream step output to the log as it runs, and record the current step and start time on the
   queue entry; `land-status` prints them.
4. Resilience: one retry for known flakes (EPERM, "engine did not become ready"); the worker is always a detached
   process, not the `--wait` caller, so closing a session no longer kills a landing.
5. Not done: a shared heavy-check lock across sessions. Parallel steps plus a scoped gate already cut the load;
   revisit if landings still stall.
6. Update AGENTS.md (section 5) to match.

## Findings (idle machine, seconds)
| Step | Time | Share of old verify |
|---|---|---|
| engine typecheck | 25–67 | 17% |
| desktop svelte-check | 25–87 | 23% |
| desktop tsc (electron) | 15 | 4% |
| unit | 35 | 9% |
| integration (serial files) | 175 | 46% |
| old total, serial | ~380 | |

Integration was the bottleneck, then svelte-check. Under load the same steps took 10–40× longer. Fixes: steps of
one entry run in parallel (wall ≈ slowest step), integration files run 4 at a time (175 s → ~70 s, 3 runs, all
green), and the gate is scoped. New wall time is ~35 s (unit tests only) to ~90 s (everything).

## Done
- `land-status` shows the running step and how long it has run.
- Docs-only, desktop-only, engine and shared changes each pick the intended checks (unit test for `checksFor`).
- Closing the session that called `land --wait` does not stop the landing.
- `npm run verify` still passes; landing this branch uses the new queue.
