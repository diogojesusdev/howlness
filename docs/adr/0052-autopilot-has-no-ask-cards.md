# ADR-0052: Autopilot has no ask-card tools and asks in its reply when truly blocked

- **Status:** Accepted
- **Date:** 2026-12-26
- **Sources:** bug report in conversation (2026-12-26): "BUG: a howlness session in autopilot should not even have access to the ask user tools?"; the user's decision in that conversation (no ask cards in autopilot; when truly blocked the agent ends its turn and asks in its reply); supersedes the "Autopilot is unchanged" bullet of [ADR-0025](0025-merge-grill-into-normal.md); mirrors [ADR-0047](0047-headless-full-tools-and-client-approvals.md) for headless sessions and [ADR-0038](0038-persona-changes-mid-session.md) for live changes; `apps/engine/src/session-mode.ts`, `apps/engine/src/sessions.ts`, `apps/engine/src/pi/tools.ts`, `apps/engine/src/features/openspec/index.ts`

## Context

A session in autopilot mode could still call the ask-card tools: `ask_user`, `ask_user_secret` and `request_capability`. Calling one stopped the turn and put a card in the chat waiting for the user, which is the interruption autopilot exists to avoid. ADR-0025 had kept autopilot "unchanged" while merging grill into normal, so it did not address tool access. ADR-0047 had already removed the same three tools from headless turns because they need the Howlness card UI and told those sessions to ask in their reply instead.

## Decision

- **Autopilot sessions have no ask-card tools.** `ask_user`, `ask_user_secret` and `request_capability` are absent from an autopilot session on both backends: PI is not given them as active tools; on Copilot, `request_capability` is left out of the engine's MCP tool list and its question elicitations (how its CLI surfaces `ask_user`) are declined. The tool host still refuses a direct call from a stale or delegated path, and the chat's capability summary reports `questions: false`. `list_capabilities` stays, and its text says which setting is needed instead of offering to request it.
- **Prompt text never tells an autopilot session to call an excluded tool.** It is told to keep going, pick a reasonable option and state the assumption, and to ask in its reply only when it truly cannot proceed without the user: a missing secret or access it cannot obtain, a destructive or irreversible choice, or an ambiguity where a wrong guess would waste substantial work. Secrets and capability requests follow the same rule: ask in the reply, never ask the user to paste a secret into the chat.
- **A live normal/autopilot switch takes effect from the next prompt.** Switching to autopilot drops the three tools and their guidance; switching back to normal restores them when the preset allows them. The engine reopens the session's agent backend for the new mode (PI on the same transcript; Copilot reconnecting its CLI session with the new MCP tool list) without losing the conversation. If the switch cannot be applied, the previous mode stays and a notice says the mode could not be changed.
- **Child sessions of an autopilot session inherit its mode.** Sub-agents, orchestration-run participants and hook-run sessions keep the parent's mode. Sessions created as their own independent work sessions without a mode keep the normal default.
- **Headless behaviour does not change.** Headless turns still exclude the same three tools regardless of mode (ADR-0047); a headless autopilot turn gets the same reply-asking text.
- **Normal mode and unattended sessions do not change.** Normal keeps the ask-card tools and its adversarial asking instructions; unattended sessions (leads, OpenSpec stage runs, reviews, runbooks, sub-agents) still get no normal asking block. The mode text and capability text are only rewritten when the session is actually in autopilot.

## Why / alternatives considered

The user decided autopilot should not have the ask-card tools at all, rather than keeping a narrow escape hatch that let it ask only when blocked: the card still pauses an unattended session, and a mode whose tool set contains an ask tool will eventually use it. Prompt wording alone was rejected for the same reason: a model can ignore guidance while the tool remains callable. Keeping autopilot's old text while removing the tools was rejected because it would tell the model to call a tool it does not have, the same problem ADR-0047 fixed for headless turns.

## Consequences

- An autopilot session cannot pause for a card. When it needs a decision, a secret or a setting, it ends its turn with the question in its reply and continues when the user answers in the next message.
- The tool list shown by diagnostics and the capability summary match the mode, and a mode switch on a running session changes the tools from the next prompt rather than the next new session.
- Normal sessions still ask with cards, and switching a session to autopilot and back does not discard its conversation.
- Changing what autopilot can ask needs a new decision that supersedes this one.
