# ADR-0007: No read-only reviewer scope: review sessions run like any other

- **Status:** Accepted
- **Date:** 2026-12-15
- **Sources:** `docs/PLAN.md` §13 R1 (the user's decision); commit `73505103` "Remove the read-only session scope" (2026-12-15)

## Context

PR Reviews originally had a "read-only reviewer" scope: a `readOnlyDenial` gate in `apps/engine/src/policy.ts` ran
**before** the approval policy, in both the PI `tool_call` hook and the Copilot ACP permission handler, for every
session with `kind: 'review'`. It refused file tools outside the session's own output folder, git commands that
changed the repo, `gh` writes, sending HTTP requests, package installs, writing MCP tools, spawning sessions, and
`task` without `read_only: true`. No approval mode lifted it, and Copilot's "allow always" was downgraded to "allow
once". It was a guardrail in the engine process, not a sandbox, and a review that needed to write could not.

## Decision

The read-only scope is removed (the user's decision). Reviews run like any other session — **including
`approvals: 'all'`, so a review session can write, commit and push in the repo it reviews with no card**. The Code
reviewer preset no longer excludes `edit`/`write`: its "do not edit" is an instruction in its prompt, not a gate in
the engine.

## Why / alternatives considered

The gate was not a sandbox (an agent that needed to act could not be contained in-process anyway, `PLAN.md` §4.4),
and it blocked legitimate reviews that had to write; the user decided to remove the scope rather than keep a
guardrail that looked stronger than it was. Rejected: keeping the engine-level refusal, or lifting it only with an
approval mode.

## Consequences

- "Do not edit" in a review preset is prompt-level only; nothing enforces it. A review running with approvals `all`
  can change the repo it reviews, commit and push.
- Earlier entries in `PLAN.md` §13 (R5, R6) still describe review sessions as "read-only"; they predate this removal
  and R1 is the deciding entry.
- Any future read-only guarantee belongs to a real boundary (container/VM), not to a per-session denial list.
