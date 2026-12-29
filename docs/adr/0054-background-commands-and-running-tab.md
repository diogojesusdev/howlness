# ADR-0054: Background commands wake the agent, and the side panel shows what runs

- **Status:** Accepted (superseded in part by ADR-0085: sub-agents moved to their own Sub-agents tab)
- **Date:** 2026-12-27
- **Sources:** the user's request and choices in conversation (2026-12-27): background tasks as in Claude Code, with "a sidebar, similar to session artifacts" that lets them check the work "while keeping the main chat open", "Yes, wake it" for an idle agent, and approval of the proposed rules below; `apps/engine/src/background.ts`

## Context

An agent could only run a command and wait for it, up to a time limit, so a dev server or a long test run either blocked its turn or was started with shell tricks nobody could follow or stop. Sub-agents could already run in the background, but following one meant leaving the main chat.

## Decision

- **`start_command`, `read_command` and `stop_command`** run a shell command beside the turn. Starting one passes every gate `bash` has (approval mode, deny list, CLI tool settings, untrusted content, hooks), under the name `bash`, and has no time limit. An agent has them when it has `bash`.
- **When a command ends, the session is told.** During a turn it joins that turn. An idle session gets a turn of its own. Several that end before the agent hears of them make one message.
- **It waits instead** while the user has a question or approval to answer, and after the user pressed Stop, until their next message. A command the user stopped, and any after ten such turns in a row without a word from the user, also wait for the next turn.
- **A success may pass in silence; a failure is always told to the user.**
- **Stop on the chat ends the turn only.** Background commands have their own Stop, and end when their session is archived, cleared or deleted.
- **Closing howlness ends them.** They are marked interrupted, and the agent is told with its next turn.
- **The side panel has a Running tab** with this session's background commands and sub-agents, and opens the output or the sub-agent's conversation inside the panel. It follows ADR-0049: no tab when there is nothing to list. Separate sessions the agent started stay in the session list.

## Why / alternatives considered

Leaving an idle agent asleep until the user writes was offered and rejected by the user: the point is that work continues when the tests are done. Gating the new tool under its own name was rejected because a rule against a `bash` command could then be passed by running it in the background.

## Consequences

- Sub-agents, hook runs and shared (headless) sessions do not get the tools: the first two end with their turn, and a shared session has no side panel to stop a command from.
- Copilot sessions get the three tools over the engine's MCP endpoint, behind the same gates: the CLI's permission request is judged as `bash`, and a call the CLI did not ask about is judged where it runs. They hear of a command that ends during a turn once that turn is over, because the CLI takes no message mid-turn. Commands the CLI runs in its own shell, and its own sub-agents, are not visible to howlness and stay out of the tab.
- Making sub-agents run in the background by default is a separate, later decision.
