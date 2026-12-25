# ADR-0043: Run the shared Howlness engine as an opt-in headless service

- **Status:** Accepted
- **Date:** 2026-12-25
- **Sources:** Headless design discussion and implementation request (2026-12-25), [ADR-0004](0004-electron-shell-and-page-boundary.md), [ADR-0006](0006-providers-pi-default-copilot-optional.md)

## Context

A phone and future desktop clients need to continue the same sessions while keeping their own device tools and permissions. The Pi will hold the authoritative session store and provider settings.

## Decision

- Launch the existing engine with `--headless` and a dedicated data directory. The Electron desktop continues to start its local engine under ADR-0004.
- The headless API is intended for native clients on the user's private Tailscale network. Publish the Docker port on host loopback and use Tailscale Serve for HTTPS. Tailnet access controls govern who can reach the API. Client setup requires only the HTTPS URL.
- The API creates ordinary sessions and can reopen existing sessions. OpenRouter and DeepSeek run on the Pi. Copilot CLI remains a desktop backend.
- An active client turn can offer device tools from that one client. Each call must be claimed once before execution. The client runs it under its native permissions and approvals and can resubmit the result after reconnecting. An unconfirmed outcome is reported as unknown.
- The server keeps memory and session coordination. Delegation sends a client notice. Phone and Live profiles supply per-turn conversational guidance to the agent.

## Consequences

The Pi does not need the Electron desktop runtime or a copy of each client's workspace. A shared transcript can be continued from another device at a turn boundary. Server-created child turns have no device tools of their own. Pi state persists in the container's named volume.
