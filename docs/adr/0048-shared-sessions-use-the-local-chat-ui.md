# ADR-0048: Shared sessions run the local chat UI over a chat-scoped mirror of the engine API

- **Status:** Accepted
- **Date:** 2026-12-25
- **Sources:** User request "shared server sessions should have the same UI and controls as a normal session" (2026-12-25); [ADR-0046](0046-shared-sessions-in-workspace.md); [ADR-0047](0047-headless-full-tools-and-client-approvals.md)

## Context

The first shared conversation pane was a second, much smaller chat: text only, no pickers or session actions. It would have drifted further from the local chat with every change.

## Decision

- The headless service mirrors the chat-scoped part of the engine API under `/v1/api`: state, catalogs, chat, queue, session actions, cards and attachments. Settings writes, secrets, files, terminals, reviews, scopes and backend switching are not mirrored, and the state it serves carries no server paths or hosts.
- The desktop page keeps a second `Store` for the shared server, reached only through the Electron bridge. Chat components take their store from context (`chatStore()`), so one UI serves both.
- A session a client has driven through `/v1/api` asks for approvals even without an attached turn, until the server restarts: the card is in that chat and can be answered there. This narrows ADR-0047's auto-allow to sessions no client has driven.
- The page polls (list every 5 s, open chat every 5 s, 0.8 s during a turn) while visible; the server offers desktop clients no event socket.

## Why / alternatives considered

- Extending the small shared chat was rejected: two chat UIs drift.
- Leaving retry, rewind and queued messages on auto-allow was rejected: they are started by someone looking at the chat, who expects to be asked.

## Consequences

- A new chat feature that calls a new engine route needs that route under `/v1/api`, and must use `chatStore()` and `store.api` rather than the global store and `api`.
- Copy link and backend switching are hidden in shared sessions.
- Both the shared server and the desktop app must be updated.
