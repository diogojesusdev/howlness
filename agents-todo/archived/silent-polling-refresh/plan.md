# Silent polling refresh

## Goal
Polled views (Source control, change logs) must refresh silently: keep what is on screen and update only what changed. They must not fall back to a loading state when the state is reloaded.

## Cause
Effects read a whole object (`scope`, `detail`). The store replaces those objects on every state reload, so the effects re-ran and reset their data to `null`.

## Steps
1. `ScopePage`: key the git poll on a derived scope id; keep old data on a failed poll.
2. `ChangeProgressColumn`, `ChangeLogView`: key the log effects on a derived change id.
3. Add an e2e test that forces a state reload and checks Source control stays on screen.

## Done
- svelte-check passes.
- New e2e test fails on old code and passes on new code.
