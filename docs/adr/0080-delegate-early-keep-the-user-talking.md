# ADR-0080: Masters delegate early; ordinary sessions hand off bounded subtasks, not the request

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** user request in conversation (2026-12-29): "Align delegation guidance and make them more likely to use subagents to increase productivity, speed, and user interactivity in general, but mostly for \"master\" sessions"; ADR-0108 (no cap on sessions started); `apps/engine/src/prompts.ts` (`SOLO_GUIDANCE`, `LEAD_DELEGATION_GUIDANCE`)

## Context

The instructions disagreed. Every session but the Workspace Master was told to do the work itself and never start a
session, which a Change Master also got although its own instruction says to delegate. The shared patterns text said to
default to a single thread. The Masters' prompts said to delegate but gave no trigger for when, so the user waited on
work that could have run beside the conversation.

## Decision

- **Lead sessions (Workspace Master, Change Master)** get one common rule, `LEAD_DELEGATION_GUIDANCE`: hand work off as
  soon as it does not feed the next answer (substantial research, a long build, check or review, disjoint parts, a
  second look from a session that did not do the work); reuse a compatible running or idle session; keep answering the
  user while it runs; wait inside the turn only when this turn's answer needs the result. Quick lookups and one
  dependent investigation stay with the lead.
- **Ordinary sessions** own their request (`SOLO_GUIDANCE`): bounded independent subtasks may go to a sub-agent
  (`task`, background while they continue; `start_session` for work that outlives the turn), and they verify and
  integrate the result. The whole request goes to a new session only when the user asks. Small and sequential work stays.
- The change-master session is no longer given `SOLO_GUIDANCE`; the shared patterns text no longer says "default to a
  single thread".

## Why / alternatives considered

The user asked for more delegation, mostly for Masters, and accepted fixing the contradictory guidance before touching any limit.
Rejected: raising or removing limits, new tools, forced fan-out. Nothing measured the effect; the sources give no data.

## Consequences

- Unchanged: a Workspace Master starts one new session per turn (ADR-0108); the repository's instruction files own the
  limit on sessions working at once; the user's yes is still needed for significant scope or spend; the parent verifies
  the evidence.
- The wording is checked by prompt-composition tests only. Whether it changes behaviour is observed, not proven.
- Next-step buttons that start a session stay Workspace-Master-only (`coordinator`); that is a runtime rule, not guidance.
