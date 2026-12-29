# ADR-0068: The log shows sub-agents and messages between sessions by their real names, where they happen

- **Status:** Accepted (superseded in part by ADR-0085: a click on a sub-agent line goes to the side panel, and Copilot sub-agents are howlness sub-agents)
- **Date:** 2026-12-28
- **Sources:** the user's decisions on the design mockup of 2026-12-28; extends ADR-0067; `docs/UX.md` section 6

## Context

A sub-agent was a card between two steps, and a Copilot sub-agent was one more raw call. A message to another session was
a call too, and its answer arrived much later as a notification written for the agent. The user wants people to see what
is going on and to pick up howlness's concepts (sub-agents, sessions) from the work itself.

## Decision

- A sub-agent is a line of the chapter that started it, always in sight: its name, the tag "Sub-agent", what it does now
  or what it reported, and when it worked next to the others. Opened, it shows its own chapters. When it needs the user,
  the question or approval is answered on its line.
- Copilot's own sub-agents get the same lines. They run inside the Copilot session, so opening one shows what it was
  asked and its report, not its steps.
- A message to another session, or a session started, is an entry of its own with the answer that came back and how long
  it took. A message received reads the same way. Notifications that needed nothing are one quiet line.
- The log uses howlness's own words (sub-agent, session, Workspace Master, background command), each with a short
  explanation on hover (`lib/terms.ts`), never a softer synonym.
- No extra model call. Agents are asked to name a sub-agent by the question it answers or the part it does.

## Why / alternatives considered

- **Friendlier words such as "helper":** rejected by the user, who wants the real terms learned.
- **A separate panel or a map of agents:** more on the screen, and away from the moment it explains.

## Consequences

- Copilot sub-agents are recognised by the arguments of the call (`agent_type`, `prompt`); if Copilot renames them, they
  fall back to ordinary steps.
- What a notification says happened is read from the app's own first line (`coordination.ts`): rewording it means
  updating `lib/sessionTalk.ts`.
