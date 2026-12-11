# fix-concurrent-start

## Goal
Two messages reaching an idle session together (e.g. two delegate reports to the orchestrator) must not both start a run.
Today `live.running` is only set in `#promptNow`, after several awaits in `#startRun`, so both pass the idle check and
PI throws "Agent is already processing. Specify streamingBehavior ...".

## Steps
1. Add `LiveSession.starting`, set synchronously at the top of `#startRun`, cleared when `#promptNow` has set `running` (or on failure).
2. `message()` and `#drainQueue` treat `running || starting` as busy: the message is queued, and drains when the run ends.
3. Unit test: two concurrent `message()` calls on an idle session start one run and queue the other.

## Done
Test passes, engine typecheck + unit green, landed on main.
