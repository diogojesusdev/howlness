# ADR-0046: Connect shared servers in Settings and list their sessions in the Workspace

- **Status:** Accepted
- **Date:** 2026-12-25
- **Sources:** User request to move the Shared sessions tab into Settings and list remote sessions in the Workspace tab (2026-12-25); supersedes the view placement of [ADR-0045](0045-desktop-shared-sessions.md); [ADR-0043](0043-shared-headless-engine.md); [ADR-0004](0004-electron-shell-and-page-boundary.md); commit `541bf54b`

## Context

ADR-0045 added a separate Shared sessions view beside Workspace and a top-bar tab for it. Connecting desktop Howlness to a shared server is a power-user setup: most people run local sessions only, and a connected server's sessions are sessions to read and continue like any others. A top-level tab gives the feature permanent prominence and splits conversations between two places.

## Decision

Settings → Shared server only connects to a shared Howlness server: the server address, Connect, and the connection status. It lists no sessions and shows no chat.

The Workspace tab's left panel lists a connected server's sessions in their own "Shared server" section, marked with a plug icon and set apart from the repos, folders and No workspace. Choosing a session shows its conversation in the Workspace main pane with the same send, stop, local folder and history controls as before. Local and shared selection stay separate, so moving between them keeps each place.

The top bar keeps Workspace and PR reviews only. The Electron boundary from ADR-0045 stays as it is: the main process owns the connection, claims and device-local tool results.

## Why / alternatives considered

- Keeping the separate Shared sessions tab (ADR-0045) makes a niche connection a permanent top-level destination and keeps shared sessions out of the list where people look for sessions.
- Putting the session roster in Settings mixes connection setup with daily work; a server's sessions belong in the Workspace next to local ones.
- A shared server's sessions stay visibly separate through their own rail section and plug mark, not through a separate page.

## Consequences

Connecting no longer changes the tab. A connected server's sessions appear under Shared server in the Workspace rail, and the conversation can return to Settings → Shared server from its header. The Shared sessions top-bar tab is gone.
