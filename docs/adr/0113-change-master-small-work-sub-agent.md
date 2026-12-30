# ADR-0113: A Change Master's small in-folder work goes to a sub-agent, and OpenSpec stages always go to their stage sessions

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** the user's report that Change Master session `26937d4c-0961-4c32-85a3-95e63cc9b527` was creating ordinary subsessions for simple tasks, and the user's decision ("small work goes to subagent. openspec stages always go to subsessions"); ADR-0085, ADR-0086, ADR-0087, ADR-0105, ADR-0106; `apps/engine/src/features/openspec/prompt.ts`, `apps/engine/src/config.ts`, `apps/engine/src/prompts.ts`, `apps/engine/src/policy.ts` (`MASTER_EXCLUDED_TOOLS`), `apps/engine/src/sessions.ts` (`spawnSubagent`)

## Context

A Change Master used `start_session` for trivial requests such as "Remove rollout Python tests", "Shorten sprint handoff
to dev checklist" and "Push handoff wording update". Every one became a normal task session and added a row to the
Workspaces rail, cluttering the area meant for work the user has to pick up or steer.

The capability was already there. A Change Master runs on the `workspace-master` preset, which has `delegate: true`, and
`task` is not in `MASTER_EXCLUDED_TOOLS`; it reaches `task` on both PI and the Copilot MCP bridge. A sub-agent
(`spawnSubagent`) runs in the parent's directory, on the active backend, with the parent's mode, approvals and allowed
tools; a master's sub-agent uses the full `explorer` preset, since the master's own exclusions belong to the lead. It
stays out of the rail and appears in the Sub-agents tab and inline in the Change Master thread (ADR-0085).

The prompt steered the other way: `CHANGE_MASTER_TOOLS` called `start_session` "the home of every task that is not a
stage", `WORKSPACE_MASTER_PROMPT` pointed leads at `start_session` for every requested change and described `task` as
only for an answer needed inside the turn, and `LEAD_DELEGATION_GUIDANCE` pointed leads at fresh sessions without
mentioning the sub-agent path. ADR-0087 §1 had also recorded `start_session` for non-stage work.

## Decision

1. A Change Master sends small, self-contained work in the change's own folder that is not a stage — a spec, doc or
   script edit, a small fix, a commit and push, a quick investigation — to a `task` sub-agent, not `start_session`.
   The sub-agent runs in the same turn, returns its result to the Change Master and adds no row to the rail.
2. OpenSpec stages always go through `openspec_run_stage`. A stage is never a `task` sub-agent and never a
   `start_session`.
3. `start_session` remains for a Change Master's work that needs a normal session of its own: code in another repo of
   the same multi-repo workspace (passing `repo`, with that repo's worktree and git rules) or long-running work that
   should outlive the turn or should be steerable by the user. The sibling-repo tagging and rail grouping of ADR-0106
   still apply to those sessions.
4. The shared lead wording (`WORKSPACE_MASTER_PROMPT`, `LEAD_DELEGATION_GUIDANCE` and the Workspace Master's own tool
   list) gives both masters the same rule: small self-contained work goes to a `task` sub-agent, a stage always goes to
   its stage session, and larger work goes to a session.
5. No engine gate or runtime behaviour changes: the existing `task` path already provides this, and tests assert that
   `task` stays available to the `workspace-master` preset on both PI and Copilot.

Partially supersedes ADR-0087 §1: a non-stage task that is small and self-contained in the change's own folder now goes
to a `task` sub-agent rather than a normal session. The rest of ADR-0087, including its tagging and rail ordering for
`start_session` tasks, stands.

## Why / alternatives considered

Rail rows exist for work the user can open, steer and come back to; small edits that finish inside the Change Master's
turn do not need one. A sub-agent is still visible and controllable in the Sub-agents tab (ADR-0085), so nothing is
hidden from the user. Prompt steering is the right layer because the capability and safety rules already exist and the
choice depends on the size and kind of request.

Rejected: filtering or collapsing started sessions out of the rail (the user would lose track of steerable work);
an engine cap on `start_session` from masters (cross-repo and long-running work still needs a normal session); sending
stages through `task` (stages need their gates, tags and prepared-check lifecycle).

## Consequences

- Small Change Master work no longer adds rows to the Workspaces rail, while the user still sees it in the Sub-agents
  tab and inline in the thread.
- A foreground sub-agent cannot ask the user a question itself; the Change Master answers from the brief or asks the
  user.
- `task` has no `cwd` override and runs in the parent's folder, so code in another repo still goes through
  `start_session` with `repo`.
- The routing is prompt behaviour; the existing tool policy, stage gates and sub-agent limits still apply.
