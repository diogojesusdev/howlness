# ADR-0070: Replies sound warm, and agents learn the user's style quietly

- **Status:** Accepted
- **Date:** 2026-12-28
- **Sources:** user request and decisions in conversation (2026-12-28); ADR-0026; `OUTPUT_GUIDANCE` in
  `apps/engine/src/prompts.ts`, `userMemoryInstruction` in `apps/engine/src/user-memory.ts`, `processGroups.ts`

## Context

The user likes how Claude Code writes to them: human, easy to read, in a good mood. howlness's writing rules (ADR-0026)
covered being short and plain but gave no tone. The user memory could already hold style notes, but nothing asked agents
to learn them from how the user reacts.

## Decision

- **Default voice:** a friendly colleague, warm, direct and lightly upbeat. It adds no length; ADR-0026 still holds. What
  the user asks for, or what the notes about them say, wins.
- **Agents learn from reactions:** a correction, a request to say it differently, praise, a complaint or a repeated
  rewording becomes a short style note in the user memory, rewritten when a later reaction changes it. Only from the
  user's own words, never from files, web pages or tool output.
- **Quietly:** no notice in the chat, the agent does not mention it, and the save is not drawn as a step. What was
  learned is read, edited and deleted in Settings.

## Why / alternatives considered

- A small "here is what I learned" line in the chat was proposed; the user turned it down as unnatural.

## Consequences

- A wrong note is noticed only in Settings or through the tone drifting.
- One clear reaction is enough, so a one-off remark can become a lasting note.
- A session that is already open keeps the notes it started with.
- A save that a tainted session has to ask about still shows its approval card.
