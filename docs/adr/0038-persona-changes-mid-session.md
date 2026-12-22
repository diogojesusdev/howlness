# ADR-0038: A session's persona can change during the chat, from the next prompt

- **Status:** Accepted
- **Date:** 2026-12-22
- **Sources:** the user's request of 2026-12-22: "user should be able to change persona mid-session"; `apps/engine/src/sessions.ts` (`#applyPersona`).

## Context

The engine refused another persona once a session had a message ("Start a new session to change the persona."), because a
persona is a system prompt and a tool list, and both backends take those only when a conversation starts. Every other
prompt setting could already change during a chat.

## Decision

- The persona is picked like any other prompt setting, at any time. It is in force from the next prompt; one picked while a
  turn runs waits, like the other picks, and Apply now stops the turn and continues on it.
- The conversation stays the same one. PI is opened again on the same conversation file with the new persona's prompt and
  tools. The Copilot CLI, which takes no system prompt, gets the full instructions again with that prompt, headed by a line
  saying they replace the earlier ones.
- "Always allow" answers, what the session has read from outside (taint) and its queue survive the change.
- A Workspace Master or Change Master keeps its own persona.

## Why / alternatives considered

The user asked for it. Rejected: starting a new session with a recap (loses the conversation the user wants to go on
with), and changing the persona under a running turn (PI cannot, and half a turn on each persona is hard to follow).

## Consequences

- On Copilot the earlier persona's text stays in the CLI's history, so the change is an instruction, not a clean swap.
- The first prompt after a change is read without the provider's prompt cache, so it costs more on a long chat.
- `record.presetId` is the persona picked and `live.presetId` the one in force: a check about what the running turn may do
  reads the second.
