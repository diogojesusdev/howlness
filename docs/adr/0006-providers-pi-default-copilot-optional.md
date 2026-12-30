# ADR-0006: OpenRouter first, DeepSeek a second PI provider, Copilot CLI an optional ACP backend

- **Status:** Accepted (cost display superseded by ADR-0099)
- **Date:** 2026-12-08 (D5 revisited; DeepSeek added 2026-12-17)
- **Sources:** `docs/PLAN.md` §1 D5 (revised 2026-12-08, 2026-12-17); `docs/PLAN.md` §13 W6; [`docs/COPILOT-BACKEND.md`](../COPILOT-BACKEND.md) §1; [`docs/DISTRIBUTION.md`](../DISTRIBUTION.md) › Editions

## Context

howlness started on OpenRouter through PI. Enterprise users have GitHub Copilot licences instead of OpenRouter keys,
so a second backend was added for licensed users (COPILOT-BACKEND.md, 2026-12-08) while OpenRouter stays the default
and main focus. The Copilot CLI exposes two programmatic interfaces: `copilot --acp` (Agent Client Protocol, one
long-lived server, many sessions, blocking `session/request_permission` and `elicitation/create`) and
`copilot -p --output-format json --stream on` (one process per turn, no approval or question channel). DeepSeek was
added on 2026-12-17 as another in-process PI provider with its own backend and key.

## Decision

- **OpenRouter (PI) is the default**, with **DeepSeek as a second in-process PI provider** (its own backend and key,
  on the same PI loop).
- **A GitHub Copilot CLI backend is optional**, selected in Settings; it is implemented over **ACP**
  (`copilot --acp`), not per-turn `-p` JSON mode. Copilot login is delegated to the Copilot CLI itself: howlness
  never stores the Copilot token.
- Copilot credits come from the CLI's own event log and are labelled AI credits, not converted to dollars; there is
  no cost field on the ACP wire.
- The published `howlness-app-copilot` edition (`--copilot-only`) is the Copilot-only build: it forces the Copilot
  CLI backend, hides the backend picker, both PI keys and the hand-off to them, and never starts the PI runtime.

## Why / alternatives considered

ACP was chosen over per-turn `-p` JSON because `-p` cannot gate a tool call after it starts: safe mode would
quietly become `--allow-all-tools`, and blocking questions would be lost — the two features that make the chat more
than a terminal (COPILOT-BACKEND.md §1). A single backend was rejected once licensed-enterprise users were in scope;
a Copilot-only *edition* is a separate package rather than an install flag because npm cannot skip a regular
dependency by flag and optional dependencies would silently be missing ([ADR-0012](0012-npm-launcher-and-editions.md)).

## Consequences

- Backend-specific gaps are real and documented: on Copilot a hook's `modify-args` becomes a refusal carrying the
  correction (ACP permissions can only allow or reject); Copilot sessions cannot ask a parent (`ask_user` `parent`
  is PI-side); Copilot hooks never fall back to OpenRouter.
- A session started on the full edition cannot be reopened in the Copilot-only edition (its backend is gone); the
  engine says how to switch (`npx howlness --full`).
- Web search keys (`BRAVE_SEARCH_API_KEY`, `TAVILY_API_KEY`) are optional and stay keyless by default
  ([ADR-0010](0010-web-search-hidden-browser-bridge.md)).
