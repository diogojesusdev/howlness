# ADR-0050: Move a session to the shared server and duplicate one back under No workspace; the shared list refreshes itself

- **Status:** Accepted
- **Date:** 2026-12-26
- **Sources:** User request "Remove the refresh button from the shared sessions list; add actions to convert a local session to a shared session, and to duplicate a shared session locally under No workspace" (2026-12-26); [ADR-0046](0046-shared-sessions-in-workspace.md); [ADR-0048](0048-shared-sessions-use-the-local-chat-ui.md)

## Context

Shared sessions and local sessions were separate lists with no way to move work between the two machines, and the shared list had a Refresh button even though the page already polls it.

## Decision

- The shared list stays on its own: the desktop page keeps polling it (and refreshing on focus, and retrying when unreachable) and the Shared server section has no Refresh/Retry button. Only New session and Server settings stay in its footer.
- A session's visible history travels between engines as a versioned `SessionBundle` plus its attachment bytes, over `GET /api/sessions/:id/export` and `POST /api/sessions/import` on the desktop engine and the same routes under `/v1/api` on the headless server. Only an ordinary idle work session travels (no leads, reviews, sub-agents, hook runs or archived sessions); hook and links rows are dropped and live subagent/run states become `interrupted`; attachment refs are rewritten to the ids uploaded on the far side; the copied session gets a recap so its next prompt knows the chat it did not see.
- **Move to shared server** (local session menu): the history is imported on the shared server and the local session becomes a pointer row (`sharedId`) with its local history cleared, keeping its workspace, title and totals. The row stays in its workspace marked Shared and opens the shared session; the remote session is not listed a second time under Shared server.
- **Duplicate to local** (shared row actions): the bundle is imported on this computer with no workspace, so the copy appears under **No workspace**; the shared session is untouched.
- Both actions appear only while a shared server is connected and ready (and hidden without the desktop bridge), and both ask for confirmation before changing anything.

## Why / alternatives considered

- Deleting the local session on a move or the remote on a duplicate was rejected: a pointer row keeps the familiar workspace placement and its title/totals, and a duplicate is explicitly a copy.
- Putting a duplicated session in the currently open workspace was rejected: the shared session belongs to the server, not to whichever local folder happens to be open.
- Sending the session through a live turn's event stream was rejected: the headless turn buffer is bounded and a transfer is one request/response.

## Consequences

- A new field in the history must be considered by the bundle export/import helpers and by attachment rewriting.
- The headless mirror gains the export and import routes; a copilot bundle is refused on the shared server.
- The shared server and the desktop app must be updated together.
