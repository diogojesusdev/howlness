# ADR-0045: Open Pi sessions from the desktop app

- **Status:** Superseded by ADR-0046
- **Date:** 2026-12-25
- **Sources:** Request to continue shared sessions from PCs and AIssist (2026-12-25); [ADR-0043](0043-shared-headless-engine.md); [ADR-0004](0004-electron-shell-and-page-boundary.md)

## Context

The Pi stores shared sessions and already negotiates device tools with AIssist. Desktop users want the same conversations on multiple PCs and expect files and commands to resolve on the PC they are using.

## Decision

The desktop app has a Shared sessions view with an optional HTTPS server address. The Electron main process owns the connection, claims and tool results. The renderer keeps its existing content security policy. Shared and local views keep their own session selection.

A shared session can use a folder selected through that PC's native picker for the lifetime of the app. The client offers local listing, text reads, text writes and shell commands only when a folder is selected. Writes and commands ask for native approval, and a command runs with the local user's permissions. Tool results follow the shared turn's existing claim protocol.

## Consequences

The same shared session can use different folders on different PCs. The Pi remains the authority for chat history, memory and inference. A client with no selected folder can continue the conversation with the server's own session and memory tools.
