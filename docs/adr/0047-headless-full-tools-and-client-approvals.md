# ADR-0047: Headless sessions get the full server tool set, with approvals sent to the client

- **Status:** Accepted
- **Date:** 2026-12-25
- **Sources:** Headless tool parity request from the AIssist integration (2026-12-25), user decisions recorded in that session, [ADR-0043](0043-shared-headless-engine.md), [ADR-0025](0025-merge-grill-into-normal.md)

## Context

The headless service shipped with a small `HEADLESS_TOOLS` allowlist and force-disabled capabilities such as MCP, notes, artifacts and worktrees. A session started from a headless client, and any child session it delegated to, therefore lacked tools every normal Howlness session has, including `web_search` and `web_fetch`. Approvals also had no headless transport: a foreground turn on the `safe` policy would wait forever for a client that could not answer. The prompt language still named `ask_user` and `request_capability`, which headless sessions do not have.

## Decision

- Headless sessions — including child, delegated and launched sessions — get the same server-side tools and capabilities as a normal local session, following normal preset selection. `device_tool` remains only in the initiating client turn; server-created child turns never get device tools (ADR-0043). A headless child may request a worktree like any other session.
- `HEADLESS_TOOLS` is replaced by a three-name denylist: `ask_user`, `ask_user_secret` and `request_capability` stay out of headless turns, because they need a Howlness card UI. `list_capabilities` remains. Prompt, skill, mode and capability text is tool-neutral or per-session adjusted so a headless turn is never told to call an excluded tool; it asks in its reply instead.
- Approvals are wired through the headless API. A foreground headless turn pauses on an approval-needing tool and publishes `approval.asked`; the connected client answers with `POST /v1/sessions/:id/approval` (`allow_once`, `allow_session`, `allow_always`, `deny`). The server's existing approval policy still applies, including deny patterns, sensitive paths, My Notes writes, disabled tools and preset limits.
- Child and background sessions started on the server auto-allow approval-needing server tools, because no client turn is attached to answer them.
- Live mode keeps ask-user tools disallowed; the model asks conversationally.

## Why / alternatives considered

- Keeping a small allowlist was rejected: it silently removed tools a normal session has (web, MCP, files, orchestration) and made the shared Pi behave like a different product.
- A server-side "allow all" for foreground turns was rejected in favor of client approvals, so the user still sees and decides tools that touch the shared server.
- Serving `ask_user` cards headlessly would require a new question/secret/capability request API and renderer; the user chose to exclude those three tools for now and use prose questions instead.
- Auto-allowing child sessions follows the precedent of Copilot's own session tools and is accepted as a bypass risk; the alternative was child turns waiting forever on an absent client.

## Consequences

- The headless API gains one route and two turn events, and desktop clients must forward approvals to the UI. Older clients keep working for approval-free tools but cannot answer a waiting approval.
- Headless sessions can now run shell commands, write files, use MCP servers and start worktree-backed work; operators rely on the existing approval policy, deny patterns and Tailscale access controls.
- The three card tools remain unavailable headlessly until a question API exists.
