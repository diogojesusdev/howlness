# ADR-0115: Record every model call in a ledger; workspace and app costs keep deleted sessions

- **Status:** Accepted
- **Date:** 2026-12-30
- **Sources:** user decisions in conversation (2026-12-30): "I want to add special tabs for showing metrics at the session, workspace, and global (entire app) levels", "Hints have to be stuff users have control over", "Implement all of them now"; `docs/COST-METRICS.md`; supersedes ADR-0051 in part (its clause that the workspace total drops)

## Context

howlness knew one cost figure per session and one per day. It could not say which turn, model or part of the context
the money went to. ADR-0051 made a deleted history leave the workspace total too, so a total could fall without
anything becoming cheaper.

## Decision

- **Every model call is one line** in `usage/YYYY-MM.jsonl` in the data folder (`usage-ledger.ts`), on every backend,
  howlness's own calls included. Lines hold numbers, ids, model names and kinds of tool. **Never** message text, paths,
  commands or tool arguments. Nothing is sent anywhere.
- **Deleted and cleared sessions stay in the workspace and app costs**, as one "Deleted sessions" row. A session's own
  figure still resets, and an OpenSpec change still keeps its total (ADR-0051).
- **A sub-agent, side chat, hook or approval check counts for the session that started it**, in the turn it ran in.
- **The views show one backend at a time**, the active one, as ADR-0103 does. A session shows its own.
- **A hint must be something the user can do, with a button that does it.** At most one per session, decided by fixed
  rules without a model call, and a switch in Settings turns hints off. What only the agent can change belongs to howlness internals.
- **Only a session started by "Review costs with AI" has the `read_costs` tool.** A workspace review sees its workspace only.

## Why / alternatives considered

- Reading transcripts and Copilot logs on demand was rejected: it is slow, PI keeps no per-part figures, and the
  history goes when a session is deleted.
- Giving every session `read_costs` was rejected: every session would pay for its definition in every call.
- What a call paid for is an estimate (the length of each part, scaled to the tokens the backend reported). Providers bill
  tokens, not kinds of content; the views say so.

## Consequences

- History starts when this lands. A Copilot session that is used or opened again also gets its earlier calls from the CLI's log.
- The files grow by about 300 bytes per call and are not pruned.
- The cost in the workspace header stays the sum of the sessions that exist; the Cost view is where deleted spend shows.
- A new kind of model call made by howlness has to be recorded too (`CostRecorder.own`), or it is missing from the views.
