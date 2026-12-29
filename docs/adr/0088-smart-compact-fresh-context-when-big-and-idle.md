# ADR-0088: Smart compact starts a fresh model context on its own when a session is big and idle

- **Status:** Superseded by ADR-0096
- **Date:** 2026-12-29
- **Sources:** user request in the Workspace Master session (2026-12-29: "silent context rollover but giving a window of the last prompts and as well to the new context", "Maybe don't include the tool call payloads in the history", "make this work on all other sessions … I want to reduce costs overall", the two-tier thresholds with 10 minutes idle for normal sessions, the **Smart compact** control in the compaction popover, and the concern that the recap "might lose the essence of what was being done, what was the goal"); ADR-0071; ADR-0051; ADR-0023; `apps/engine/src/rollover.ts`, `apps/engine/src/recap.ts`

## Context

A long session pays to re-read its whole context on every prompt. The provider's prompt cache makes that cheap while it is
warm, but it goes cold after a few minutes of idle; the next prompt then pays the full price of the large context again. The
only relief was **Compact session** (ADR-0071), which the user has to remember to press, and which asks a model to write a
summary (one more paid call, and a summary can drop detail).

## Decision

Before a prompt is sent (never during a turn), the engine starts a **fresh model context** for the session when all of these
hold, and the session's **Smart compact** switch is on (it is on unless set off, per session):

- Two tiers, by the size of the context (`contextTokens`) and the time since the last turn ended (`lastTurnEndedAt`):
  - **Lead sessions** (Workspace Master, Change Master): at 40,000 tokens after 5 minutes idle (cold cache), or at 80,000
    tokens whatever the idle time (warm ceiling).
  - **Every other session:** only cold, at 100,000 tokens after 10 minutes idle.
- Never for sub-agents, hidden hook runs, side chats, a session with no assistant reply yet, or a prompt howlness wrote itself
  (a retry, the silent plan reminder, an internal or inbox message).

No model writes a summary. The backend conversation is closed and a new one opened (Copilot: a new CLI session, connected
before the old one is closed so a failure leaves the old context in place; PI: a new conversation file). The session's spend
is folded into `copilotCreditsBefore` as on a backend switch, so lifetime cost never drops or double counts. The context meter
shows the fresh size at once.

The new context starts from a **conversation-only recap** (`rolloverRecap`), sent in the first prompt:

1. the **goal and plan** (`describePlan`) when there is one;
2. the user's **opening request**, pinned, when it is older than the window (capped at 1,200 characters);
3. the **files edited or created** so far;
4. the **reference docs read** earlier, as paths only (markdown files, `*.instructions.md`, anything under `docs/` or
   `openspec/`; the latest 15, never their contents), so the model knows which ADRs, specs or convention files it relied on;
5. the **skills loaded earlier** (from the skill history and `skill` tool calls or `SKILL.md` reads in the thread), minus the
   ones picked for the session, whose text every prompt already carries, with one line telling the model to load again any
   that still apply before editing;
6. the **latest 6 turns** word for word, oldest first, each clipped and the whole capped so a pasted giant cannot re-bloat the
   context;
7. a `read_session(session_id, part="transcript")` pointer when the model has that tool.

Tool calls and their output, and howlness's own internal reminders, are left out of the recap. The rollover also clears the
session's "mode announced" mark, so the fresh thread gets the mode text as a first announcement and not as a change from a mode
it never saw. (The mode text was already sent on every turn, so this only avoids a stale "earlier mode instructions no longer
apply" line.)

The user's thread is **unchanged**: every message stays, and one quiet divider (`— fresh context started —`, a `compaction`
item flagged `rollover`) marks the point. It does not count in the session's `compactions` metric, which stays the number of
compactions of the model's own context by the CLI or by **Compact session**.

The **context meter popover** gets a **Smart compact** switch above **Compact session**, on by default. **Compact session**
stays available while it is on (it is blocked only by its existing rules: nothing to compact yet, or a running turn).

**Rewind:** Copilot rewinds across a rollover as it does any rewind (a new CLI conversation and a "rewound" recap). PI refuses
a rewind to a prompt from before the last rollover with a plain message, because that conversation file is no longer the live
one.

## Why / alternatives considered

- *Why:* the user wants lower cost overall, and the expensive case is a big context re-read cold. Doing it between turns,
  while idle, costs the user no wait they would not already pay.
- *No summarising model call* (the user's request for a window of recent prompts instead): a summary costs a call and can
  drop detail. A word-for-word window is free and exact.
- *Tool payloads left out* (the user's request): they are the bulk of a context and the least useful to carry. The model can
  read them back on demand with `read_session`.
- *The anchor* answers the user's concern that a short window loses the goal: the plan, the pinned opening request and the
  files touched survive even when the window has moved on.
- *Warm rollover only for leads:* a lead is long-lived and large; rolling a normal session while its cache is warm would
  throw away a cheap context for a saving that is not there.
- *Rejected:* rolling over mid-turn (loses work in flight); a separate button instead of a default-on switch (the user wanted
  it automatic and on); disabling **Compact session** while Smart compact is on (the user chose to keep it enabled).

## Consequences

- A rolled-over session answers from a recap, not the full history: older detail is reachable only through `read_session`.
  Anything the user needs to keep exactly must be in the plan or the recent turns. The switch is the escape hatch.
- The thresholds are constants in `apps/engine/src/rollover.ts`; changing them is a small edit, but changing who is excluded
  or what the recap carries needs this ADR revisited.
- `compactions` counts only model-context compactions; the number of rollovers is the number of dividers in the thread.
- The skill and doc lists name what was loaded; they do not carry it. Skill text comes back only if the model loads it again
  (a later change can re-send pinned skills verbatim).
- Real Copilot and PI backends have not been exercised for this yet beyond fakes; the first rollovers on a real session
  deserve a look.
