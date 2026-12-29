# ADR-0083: Plan reminders ride on tool answers, and cost no extra turn

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** the user's request in the Workspace Master session (2026-12-29): "sessions keep forgetting to set a TODO with steps and updating progress … How can we improve it without introducing unnecessary costs and delays?", then "Agree with all of those. implement"; `apps/engine/src/plan.ts`, `apps/engine/src/plan-sql.ts`, `apps/engine/src/sessions.ts` (`#planFooter`, `#mirrorSqlTodos`, `#nudgeStalePlan`)

## Context

The session header shows the goal and todo list only when the agent writes it. Agents forgot. The old backstops
were extra silent model turns: a reminder queued during a turn and run after it, and a "you showed no plan" turn
after the work was done. Each one costs a full request and delay, and the second one invented a list nobody needed
any more. On Copilot the plan tools arrive as `howlness-*` MCP names, so they were also counted as work and
triggered the reminders they were meant to prevent. Copilot's own `sql` `todos` table left the header empty.

## Decision

- **A one-line footer on tool answers, no extra turn.** After `PLAN_REMINDER_TOOL_CALLS` (4) tool calls without a
  plan write, the next answer of a tool that is not a plan tool ends with `[Plan: …]` (the open count and the next
  step, or "none yet" for an empty list), then again every 4 calls until the plan is written. PI adds it in the tool-result
  hook; Copilot adds it to the answers of howlness's own MCP tools. Nothing is queued mid-turn any more.
- **Fewer plan calls.** `set_goal` takes optional `todos`, so the first call sets goal and steps. `todo_tick`
  promotes the next pending step to `in_progress` when it completes a step and none other is in progress
  (`advance: false` turns that off).
- **No retroactive turns.** The end-of-turn "no plan" nudge is gone. Only two end-of-turn nudges remain: a changed
  goal over old steps, and open steps left untouched by a lead session (master or coordinator).
- **Earlier and sharper guidance.** `PLAN_GUIDANCE` sits right after the working principles, in about four lines, and
  Copilot is told to use the howlness tools, not its `sql` todos table. A fresh session with no plan gets a one-line
  `<plan>` hint on each user prompt.
- **Copilot's `sql` todos are mirrored.** A small pure parser (`plan-sql.ts`) reads simple `INSERT`, `UPDATE … SET
  status` and `DELETE` statements on `todos` and writes the visible list. Anything else is ignored. Once the agent
  writes the plan with its own tools, the mirror stops: the agent's list is the truth.

## Consequences

- No added credits or latency for plan visibility; the cost is about 20 tokens on every fourth tool answer.
- Known limit: on Copilot the footer only rides on howlness MCP tool answers. A turn that calls none gets no footer; the
  prompt hint and the guidance are all it has.
- A footer is advice the model can ignore. The effect on behaviour was not measured with a real model.

## Alternatives considered

- Keep the silent post-turn turns: reliable but a full request each, and too late to help the user watch progress.
- Force a plan with a tool-call gate: it would block work and add friction for questions that need no plan.
