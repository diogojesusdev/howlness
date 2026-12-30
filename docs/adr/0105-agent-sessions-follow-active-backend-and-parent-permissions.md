# ADR-0105: Agent-started sessions follow the active backend, inherit their parent's permissions, and reviews move backend in place

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** user reports and requests in conversation (2026-12-30): "subagents are not having the same permissions as agents. why? should be the exact same, no special restrictions"; "why the fuck did a session start a new subsession on opus (provided by copilot backend)? the copilot backend was not active anymore. it was deepseek. ensure this type of thing doesn't happen also for subagents and any other relevant stuff"; "also, allow pr review sessions to migrate backend as well"; "I think the real issue is that agents are even able to launch sessions with their old backen models. can you check?"; supersedes in part ADR-0085; extends ADR-0060 and ADR-0092; `apps/engine/src/sessions.ts`, `apps/engine/src/reviews.ts`, `apps/engine/src/pi/tools.ts`, `apps/desktop/src/lib/handoff.ts`

## Context

A Copilot review session could start on an old model while DeepSeek was the active backend, because a stored review or
group configuration carried its backend and model into every new session. Agents could also pass any backend to
`start_session` and `list_sessions` showed every backend's models. Sub-agents were created on the active backend but silently lost the parent's approval mode and allowed tools, and
used the default `explorer` preset even when the parent's preset was limited (checker, read-only, or a custom one).
A caller never asked for those restrictions. Meanwhile the user could not move a review session to another backend at
all.

## Decision

- **The user's active backend is the only backend an agent can start a session on.** `start_session` has no backend
  choice; the host ignores a raw backend field and refuses another one. `list_sessions` and `sessionCatalog` show only
  the active backend's models. A stored review run or group keeps its role, effort and other settings, but starts new
  sessions on the active backend and drops a model or Copilot context tier from another backend. `sessions.create`
  ignores any foreign model reference, and `spawnSubagent` resolves its child on the active backend, never inheriting a
  parent model from another backend. The user's own UI paths (new-session dialog, backend switch, settings) still pick
  any backend.
- **A sub-agent runs with the parent's effective permissions.** It inherits the parent's approval mode and allowed
  tools; when the parent's preset is restricted (a tool list or exclusions) the child inherits that preset instead of
  the default `explorer`, while an explicit `read_only` or `preset` in the task call stays the caller's choice. The lead
  preset (`workspace-master`) keeps its sub-agents as explorers because its limits are coordination-only. A parent on
  `ask` still asks.
- **On the Copilot backend a sub-agent defaults to Copilot Fusion.** When the caller names no model and the catalog
  offers `copilot/fusion`, the child starts on Fusion (High unless said otherwise); an explicit model stays. Guidance
  in the `task` and `start_session` tools and `list_sessions` tells agents to prefer Fusion for routine work.
- **A PR review session can switch backend in place.** `switchBackend` accepts reviews and keeps their id, transcript,
  kind and review link; the desktop switch menu offers the move like any work session.

## Why / alternatives considered

- **Remembering a session's backend and model in review configurations:** it kept re-runs on a backend the user had
  left, starting the wrong runtime and model. Rejected; only an explicit pick in the current action or the active
  backend applies.
- **Keeping a hard read-only sub-agent preset and separate approval defaults:** it looked like an implicit restriction
  and left blocked tools the user had allowed. Rejected in favour of exact inheritance with explicit caller choices
  kept.
- **Inheriting the parent's model on Copilot:** ADR-0085's original inheritance is superseded for Copilot by the Fusion
  default (ADR-0092 already makes Fusion High the Copilot default); other backends still inherit a matching parent
  model.

## Consequences

- ADR-0085's statement that a sub-agent inherits the parent's backend and model is superseded by this ADR; its other
  decisions stand.
- A review moved to another backend loses its old runtime conversation and gets the switch recap like any session; a
  resumed interrupted run continues existing slot sessions where they are and starts any new slots on the active
  backend.
- A sub-agent on the Copilot backend may run on Fusion while its parent runs another model; the cost and token
  difference is expected and can be overridden with an explicit `model` in the task call.
