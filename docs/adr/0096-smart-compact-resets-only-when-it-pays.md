# ADR-0096: Smart compact resets or trims a context only when that costs less, and carries the decisions over

- **Status:** Accepted
- **Date:** 2026-12-29
- **Sources:** user request (2026-12-29: judge Smart compact, then "Do everything you believe will make smart compaction better than default compaction for both intelligence, keeping focus on goals, and mainly costs"); supersedes ADR-0088; ADR-0071; ADR-0097; a replay of the user's own usage logs (344 Copilot CLI sessions and the PI conversations of 141 sessions with 30 or more calls); `apps/engine/src/rollover.ts`, `apps/engine/src/recap.ts`, `apps/engine/src/pi/trim.ts`

## Context

ADR-0088 started a fresh context at fixed sizes: 40,000 tokens (cold) or 80,000 (warm) for a lead, 100,000 (cold) for
other sessions. The replay showed what that misses:

- A fresh howlness session on Copilot already holds about 53,000 tokens of instructions and tools, so a lead could be reset
  after every short break with nothing to shed, and the warm limit reset it again after a few prompts. A warm reset has to
  write the new context to the cache (about 25 times the price of reading it), so this could cost more than it saved.
- The cache lifetime was guessed. The Copilot CLI logs the real expiry; DeepSeek still served 87% of a prompt from its cache
  after 10 to 60 minutes.
- Most spend was inside long turns, which a reset between prompts never reaches.
- The recap kept 6 turns in about 3,000 tokens, and lost the user's answers to questions once they were older than that.

## Decision

**When a fresh context starts** (between turns, `rolloverReason`), one rule for every session, leads included. It counts
*growth*: the context size minus the size of the first call of this context.

- Cold cache and at least 30,000 tokens of growth. Cold is the expiry the Copilot CLI logs; else 5 minutes after the last
  turn, 2 hours for DeepSeek models.
- Warm cache: only at 120,000 tokens of growth, or at 75% of the window with 40,000 of growth, where the backend is about to
  pay a model for a summary.
- Never for sub-agents, hook runs, side chats, a session with no reply, or howlness's own prompts. A message from another
  session may now start one; a sub-agent's question may not.

**Inside a turn, on PI** (`pi/trim.ts`): old tool output is left out of what the model is sent, also between two calls of the
same turn. Messages, tool calls, skills, answers from the user and the latest 80,000 characters of output stay. Each result left out
names how to read it back. Results go in batches, oldest first, and stay out, so the cached prefix does not move between batches:
32,000 characters on a cold cache; on a warm one 160,000, and only when it earns the rewrite back within 20 calls at the
prices of the model. The conversation file is never changed. A context that a trim makes small enough is not reset.

**What the recap carries** (at most about 9,000 tokens, still with no summary call): the goal and plan; the agent's **working
notes**; the opening request; **every later request** of the user in short; **every question the user answered**; files written, docs
read, skills; the last tool calls by name; the latest 8 turns, the last two almost in full.

**Working notes** are an optional `notes` field of `todo_write` and `todo_tick`, so the agent keeps them in calls it makes anyway.

**`read_session` part=item** returns one message or tool result in full. Before, the transcript cut each result to 600
characters although the recap pointed there for them.

**The divider** in the thread shows the size before and after, and its item records whether the cache was cold or warm.

A prompt that is cancelled before it reaches the model no longer uses up the recap or the skills it carried.

The per-session **Smart compact** switch (on by default) governs both the reset and the trim. The user's thread is unchanged,
as in ADR-0088, and so are the spend carried over and the rules for rewinding.

## Why / alternatives considered

- *Growth, not size:* only growth can be shed; the rest is paid again by the fresh context.
- *Replay of the real logs*, as a share of spend, by how much the agent reads again after a reset. howlness sessions: the old rule
  +4.3% at 8,000 tokens and -2.9% at 15,000; this one +5.4% and +2.1%. Leads: +10.1% and -15.0% before, +20.6% and +15.8% now.
  Trimming alone cut PI prompt cost by about 17% on OpenRouter and 5% on DeepSeek in the replay, where a few
  DeepSeek sessions got dearer (the worst by 10%). These are estimates from past sessions, not measured savings.
- *A summary by a model* stays rejected (ADR-0088): it costs a call and drops detail. The working notes are written by the agent
  that knows what matters, when it happens.
- *Rejected:* dropping the model's old reasoning too (some providers refuse a tool call without it); stopping a Copilot turn to
  reset it (loses work in flight).

## Consequences

- Copilot turns cannot be trimmed: the CLI owns that conversation and compacts it itself near its limit. A long-context
  tier lets one turn grow several times larger, and cost more.
- Reasoning and the arguments of old tool calls still grow within a turn.
- The numbers are constants with their reasons beside them; the dividers' sizes are what to check them against.
- Changing who is excluded, or what the recap carries, needs this ADR revisited.
