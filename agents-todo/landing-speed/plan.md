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
5. Load: heavy checks of the queue and of `npm run verify` take one shared lock, so sessions do not stack them.
6. Update AGENTS.md (section 5) to match.

## Done
- `land-status` shows the running step and how long it has run.
- Docs-only, desktop-only, engine and shared changes each pick the intended checks (unit test for `checksFor`).
- Closing the session that called `land --wait` does not stop the landing.
- `npm run verify` still passes; landing this branch uses the new queue.
