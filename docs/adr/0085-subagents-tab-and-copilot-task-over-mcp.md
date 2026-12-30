# ADR-0085: Sub-agents have their own side-panel tab, Copilot's run as howlness sub-agents, and a click in the log goes to the tab

- **Status:** Accepted (model inheritance superseded in part by ADR-0105)
- **Date:** 2026-12-29
- **Sources:** the user's request and choices in conversation (2026-12-29): "allow users to interact with subagents via the right sidebar, where users can list, interrupt and interact with them", "clicking on subagents on the session log teleports to this side view directly to the target subagent"; confirmed choices: Copilot sub-agents through howlness's own `task` over MCP, a dedicated Sub-agents tab, teleport only with no fold in the log; supersedes in part ADR-0054 and ADR-0068; `apps/engine/src/sessions.ts`, `apps/engine/src/copilot/host.ts`

## Context

The side panel's Running tab listed background commands and the sub-agents together (ADR-0054). A Copilot session's
sub-agent ran inside Copilot's own opaque `task` tool, so it never reached that tab, could not be stopped one by one
and could not be written to; opening its line in the log showed only its prompt and report (ADR-0068). A sub-agent line
in the log also folded open in place, which made the log long and duplicated the panel.

## Decision

- **Copilot sessions use howlness's `task`.** The engine's MCP server gives Copilot the `task` tool, and the CLI is
  started with its own `task`, `read_agent`, `write_agent` and `list_agents` excluded
  (`OWN_SUBAGENT_ARGS` in `copilot/host.ts`), and the first prompt says to use `howlness-task` (with `background: true`
  for long jobs). Every sub-agent of a Copilot session is a child session (`kind: 'subagent'`) like a PI one: it inherits
  the parent's backend, model and effort, forwards `⟦att:N⟧`, obeys the sub-agent depth and count caps, and stops when
  the parent stops. A foreground call is its own abort: closing the MCP request or stopping the parent aborts the child.
- **The side panel has a Sub-agents tab, and Running holds background commands only.** The tab lists the open session's
  sub-agents, working ones first, then the ended ones, each with its state, time, latest line and a Stop button while it
  works. Opening one shows its conversation, the same Stop, the Open button for its own session, a box to write to it
  (steer on PI, queue on Copilot) and, while it waits, its approval or question to answer right there. The tab and the
  collapsed edge show a count of working ones, or a warning count of those that need the user.
- **A click on a sub-agent line in the log goes to that sub-agent in the tab**: the panel opens, the tab is selected and
  the thread is opened. The line no longer folds open. What a sub-agent needs from the user stays answerable on its line.
- **Older Copilot sub-agent calls stay readable.** A built-in call already in a stored log is listed in the tab with its
  prompt and report only, without Stop or a box, since no session exists for it.

## Why / alternatives considered

- **Read Copilot's built-in `task` from its events:** gives a list but no Stop and no messages, and stays opaque. Rejected
  by the user for full parity with PI sub-agents.
- **Keep sub-agents in Running:** commands and agents need different actions and wording; the user chose a tab of its own.
- **Click folds the line and the panel link is separate:** rejected by the user in favour of one place to follow a
  sub-agent.

## Consequences

- ADR-0054's list of what the Running tab shows, and ADR-0068's opening of a sub-agent line in the log and its "Copilot
  sub-agents show only prompt and report" rule, are superseded by this ADR; the rest of both stands.
- Whether the Copilot CLI honours `--excluded-tools` in ACP mode, and whether it times out a long foreground MCP call,
  were not verified; the guidance asks for `background: true` on long jobs. If a CLI release ignores the exclusion, its
  built-in sub-agents appear as the older read-only entries.
- A new kind of thing a sub-agent can wait on must be added to the shared answer cards (`SubagentNeeds.svelte`).
