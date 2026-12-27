# ADR-0053: Enter sends a message into the running turn; Ctrl+Enter queues it for after

- **Status:** Accepted
- **Date:** 2026-12-27
- **Sources:** the user's request and choices in conversation (2026-12-27): messages should reach a working agent as they do in Claude Code, without stopping it or making it drop its task; `docs/COPILOT-BACKEND.md` (no mid-turn injection over ACP); `apps/engine/src/mid-task.ts`, `apps/engine/src/sessions.ts`

## Context

A message sent while a turn ran was always queued for the end of the turn. PI sessions could already take text mid-turn, but only through a Steer button on the queued row. Steered text reached the model as a plain prompt with nothing saying the running task still stood, skipped the user's prompt hooks, and was drawn in the thread before the agent had read it; a Stop in between left it waiting inside PI for the next turn.

## Decision

- **While a turn runs, Enter (and the Send button) steers.** The message joins the turn at the agent's next step, without stopping it. **Ctrl+Enter** (Cmd+Enter on a Mac) queues it for after the turn. Shift+Enter stays a new line.
- **The agent is told what a mid-task message is:** it adds to the running request. A question is answered briefly and the work goes on, a correction applies from then on, and more work or "when you are done, …" goes into the todo list.
- **A steered message stays in the queue, marked, until the agent has read it.** Until then it can be edited or removed, and only then does it become a row of the thread. A Stop or a failed turn turns it into an ordinary queued message. A turn that ends first sends it as the next prompt.
- **The agent's first reply after it stays open in the thread**, even when more work follows, instead of folding into the steps.
- **The user's prompt hooks run on it**, as on any other prompt.
- **The queue stays** for Ctrl+Enter, for turns still starting, and for Copilot sessions, where Enter queues because ACP cannot take a message mid-turn.
- The engine's API default stays `queue`: canvases, suggested next steps and other callers choose `steer` explicitly.

## Why / alternatives considered

Removing the queue altogether was rejected: Copilot sessions would have to interrupt their work or refuse the message. Alt+Enter and Shift+Enter were considered for queueing; the user chose Ctrl+Enter, which leaves Shift+Enter as the new line. The user pointed out that "when you are done, land it" is better sent mid-run and put in the agent's plan than queued.

## Consequences

- A message is read when the current step ends, so a long command or a sub-agent call delays it.
- Steered messages are real user messages in PI's history, so rewinding to one works.
- If Copilot gains mid-turn messages, its `steering` capability turns this on there without a new decision.
