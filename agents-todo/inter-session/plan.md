# Inter-session primitives

## Goal

Sessions can read, talk to, wait for and configure each other, across scopes, and agent-to-agent messages look
different from the user's in the transcript.

## What exists (audit)

- `coordination.ts`: per-turn / per-request limits, `CoordinatorReports` (turn-end reports, only to orchestrators).
- `pi/tools.ts`: `task`, `start_session`, `message_session`, `rename_session`, `archive_sessions`, `list_sessions`,
  `link_sessions` — all scoped to the session's own repo/folder; no way to read another session, wait for it, or
  configure its model/effort/mode.
- Timeline `user` items carry `from: 'orchestrator' | 'app' | …` but not who sent them.
- `task` blocks until the sub-agent ends; no model/effort choice, no background mode (MAI has both).

## Steps

1. Protocol: `MessageSender` (`sessionId`, `title`, `emoji`) on user timeline items, queued messages and
   `message.user`; `'session'` origin for messages from a non-orchestrator session.
2. Engine:
   - `read_session` (summary / transcript / plan / artifacts list / notes) and `read_session_artifacts`, by id or
     session link, any scope, with size limits.
   - `message_session` from any session to any session (any scope), with `notify_me` so the reply arrives as the
     next message (any session, not only orchestrators).
   - `wait_for_session` (turn end / idle / text appears, timeout, abortable, refuses a wait cycle) and
     `watch_session` (subscribe to the next turn end).
   - `start_session` takes `model`, `effort`, `mode`, `backend`; `configure_session` changes model, effort, mode,
     approvals, skills of an existing session; validated against the catalog `list_sessions` prints.
   - `task`: `model`, `effort`, `background`.
   - Limits: keep MAI's per-request cap; add configure/wait counters.
3. UI: a user bubble with a `sender` shows "from <session>" with a button that opens it.
4. Tests: unit (coordination, tools), integration: message + wait round-trip on the mock provider.

## Done

Tools work in the app, `npm run verify` passes, landed on `main`, unverified parts reported.
