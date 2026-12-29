# ADR-0097: Give a skill's text once per model context, and bring recently used skills back by themselves

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** user request (2026-12-29: cheaper sessions "without it feeling like it has amnesia or ignoring/summarizing/compacting important SKILL files", then "Do everything you believe will make smart compaction better"); supersedes ADR-0089; ADR-0096; `apps/engine/src/skills.ts`, `apps/engine/src/sessions.ts` (`#skillsText`)

## Context

ADR-0089 kept a skill word for word across a compaction or a fresh context only when it was pinned or marked persistent. Any
other skill the agent had read was only named, so a rule was lost unless someone had thought of marking it. Skills *picked* for a
session had the opposite problem: their full text went out with every prompt and piled up in the context. And after a
compaction in the middle of a turn, every skill was missing until the user's next message.

## Decision

- **Picked skills** are sent in full once per model context, again when their file changes, and after every compaction, fresh
  context or rewind. Prompts in between carry one line that names them.
- **Persistent skills** work as in ADR-0089: pinned with `pin_skill`, or marked in Settings and then read; in full after every
  compaction or fresh context; a workspace's mark wins over the global one; a mark never loads a skill into a session that
  did not read it; `pin_skill` with `persistent: false` opts a session out. Skills only the Copilot CLI lists cannot be persistent.
- **Skills the agent read** come back in full too, without a mark: latest first, up to 24,000 characters together. The recap
  names those that did not fit. A skill unpinned for the session stays out.
- **In the middle of a turn** they come back before the model goes on: on PI as a message before its next call, on Copilot with the
  next result of one of howlness's own tools, else with the next prompt.
- Never summarised, and never placed inside the envelope that marks outside text as untrusted.

## Why / alternatives considered

- Losing a rule costs more than carrying it: about 6,000 tokens once per reset, against drift or loading the skill again.
- Persistent still has a use: it has no size limit, and does not depend on how recently the skill was read.
- Repeating the text on every prompt (as before for picked skills) buys nothing while the first copy is still in the context.

## Consequences

- A one-shot skill may come back after a reset although its job is done; the text says to follow it only where it applies.
- A Copilot turn that calls none of howlness's tools after a compaction still waits for the next prompt.
