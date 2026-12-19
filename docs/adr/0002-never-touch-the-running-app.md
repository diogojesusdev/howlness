# ADR-0002: Never touch the user's running app, its data folder or `~/.howlness`

- **Status:** Accepted
- **Date:** 2026-12-19 (recorded)
- **Sources:** [`AGENTS.md`](../../AGENTS.md) rules 5–6 and §2

## Context

The user normally has the installed howlness window open on the same machine while agent sessions work on the
repository. That window owns `%APPDATA%\com.howlness.app` (its sessions, attachments, `.builtin` skills) and the
user's `~/.howlness` (their agents, skills, MCP servers, agentic hooks). The Electron shell holds a
single-instance lock on the data folder and starts the engine on a random port with `HOWLNESS_USER_DATA`, so
`HOWLNESS_DATA_DIR` and `HOWLNESS_PORT` do not isolate a second launch: two windows would share one session store,
and an automated test driving the real window would read and write the user's live sessions and skills.

## Decision

A session never launches the installed app (`npm run app`, the desktop shortcut, the installed exe), never kills,
restarts or attaches to its processes, and never writes into `%APPDATA%\com.howlness.app` or `~/.howlness`.

For UI checks a session uses its **own** worktree dev server (`npm run dev:fake` on the ports the worktree printed,
with its own `.dev-data`) and the `ui_*` headless browser. When something can only be seen in the desktop window (the
shell, clipboard, drag-and-drop, file pickers, notifications, native integration), the session says so and asks the
user to look — it does not open the window itself.

## Why / alternatives considered

Two Electron windows cannot exist at once (single-instance lock, one data directory), so "just launch it" collides
with the user's own window and shares their store. Running against the real data would corrupt real user state.
Rejected: a second window with a throwaway `HOWLNESS_USER_DATA` — that would still touch the user's running instance
and make the session's results about the user's data, not the branch.

## Consequences

- A browser check is not proof of Electron behaviour: a feature that renders or uses native APIs is "not verified in
  the desktop window" until the user has looked at it, and the final report says so.
- Dev test data stays in the worktree's `.dev-data/`; the user's folders are read-only to sessions, never fixtures.
- The same rule is the harness memory for sessions on this repo; do not weaken it for a quick check.
