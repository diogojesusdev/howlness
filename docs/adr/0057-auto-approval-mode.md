# ADR-0057: A fourth approval mode, Auto, lets a model decide risky tool calls, and is the default

- **Status:** Accepted (what the classifier sees, what skips it, how a block is reached and how the deny list applies in Auto superseded by ADR-0069)
- **Date:** 2026-12-28
- **Sources:** user request and design questions in the session that built it (2026-12-28); Claude Code's "auto"
  permission mode as the model; `apps/engine/src/auto-approve.ts`, `policy.ts`, `pi/permissions.ts`, `sessions.ts`

## Context

There were three approval modes: Always ask, Allow reads (`safe`, the default) and Allow all. In `safe` every write,
shell command and MCP call shows a card, so a long task stops many times for steps the user would always allow;
the only way out was Allow all, which removes the check entirely. Claude Code solves this with an "auto" mode where a
classifier model judges each risky call. The user asked for the same in howlness, made the default, with the
classifier's model and effort set in Settings → Models.

## Decision

- **A fourth mode, `auto` (label "Auto").** Strictness order: ask < safe < auto < all (`loosensApprovals`), so an agent
  can never move a session into it from `safe` or `ask`.
- **It is the default.** `DEFAULT_POLICY.mode` is `auto`. A stored `safe` moves to `auto` only when the user never
  picked it: picking a mode in Settings sets `approvalPolicy.modeChosen`, and a chosen mode (and any `ask` / `all`) is
  kept (`migratePolicy`).
- **What runs without the model:** everything `safe` allows (read-only tools, howlness' own tools), edits inside the
  session's own folders when the session is not tainted and the path is not a protected one, tools allowed for the
  session, and "always allow" tools — except shell tools, whose "always allow" is ignored in auto so each command is
  judged. Deny patterns and protected paths still deny first, as in every mode.
- **Everything else goes to the classifier** instead of a card: one model call on the session's own backend. On PI it
  is a plain completion; on Copilot it is a hidden read-only session (a `hookRun`), removed after the answer. Its cost
  is added to the session's cost.
- **What the classifier sees:** the user's messages, the names and titles of the calls already made (not their
  output), the repository's instruction files (`AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`) and the
  proposed call with its arguments. **Never the agent's own text**, so the agent cannot argue its way past it.
- **Tainted sessions** (untrusted content read) also go to the classifier, flagged as tainted with a stricter rule,
  instead of always showing a card.
- **Verdicts:** allow runs the call; block refuses it and the agent gets the reason, and a note in the chat says what
  was blocked; anything else **fails closed** to the normal card with the reason on it: no model, an error, a 15 s
  timeout or an answer with no verdict. A card a hook asked for stays a card.
- **Fallback to the user:** after 3 blocks in a row, or 20 in one session, the next calls show the card. A call that
  runs (allowed by the model or by the user) resets the streak.
- **Settings → Models → Auto approval**, per backend: the model (default "Auto" = the fastest model the backend offers)
  and the effort (default low). A model the backend no longer offers or allows falls back to the fastest, and the
  section says so. The section shows how many calls were allowed, blocked and sent to the user.

## Why / alternatives considered

- **A new mode rather than changing `safe`:** users who want a person to look at every write keep `safe`; only the
  untouched old default moves.
- **The session's own backend:** a Copilot user may have no OpenRouter key and the other way round; a fixed model
  would fail for one of them.
- **Fail closed, not open:** a classifier outage must not turn into Allow all.
- **Not shown:** the agent's reasoning and the tool outputs. The outputs are where injected instructions live, and the
  agent's text is what a manipulated agent would use to talk the classifier round.
- **MCP `readOnlyHint` is not used** to skip the classifier: nothing in howlness reads it today, and a server's own hint
  is not something to trust without a decision of its own.
- **No customisable rules and no evaluation gate in this version.** The user chose to ship the default prompt first.

## Consequences

- **Risk: tainted sessions are judged by a model.** Before, a tainted session always asked; now the classifier may
  allow a call there. The prompt tells it to be stricter when tainted, but a prompt is not a guarantee.
- **Copilot latency and cost:** each judged call on Copilot starts a hidden session, which can be slow; when it takes
  over 15 s the card shows, so on a slow machine auto behaves like `safe` more often. Each one also uses a premium
  request when the chosen model is not free.
- Headless sessions without a watching client and hidden hook runs never call the classifier: they keep their own
  rules for what would ask.
- The classifier prompt lives in `AUTO_APPROVE_SYSTEM`; changing what auto allows or blocks is a change there, and a
  change to the defaults above (default mode, fail-closed, what the model sees) needs a new ADR.
