# ADR-0017: A native `run_approach` executor and live run cards for builder-verifier, council-of-models and specialist-reviewers

- **Status:** Accepted
- **Date:** 2026-12-19 (recorded)
- **Sources:** phase 2 of the orchestration-patterns design (user-requested, 2026-12-19); builds on [`ADR-0015`](0015-orchestration-patterns.md); `packages/protocol/src/orchestrationPatterns.ts`; `apps/engine/src/approach-runs.ts`; `apps/engine/src/sessions.ts` (`runApproach`, `stopApproachRun`, quiet sub-agents); `apps/desktop/src/lib/components/ApproachRunCard.svelte`; [`docs/UX.md`](../UX.md) §5

## Context

ADR 0015 taught every session the seven orchestration patterns from one catalog, made agents announce a fitting pattern
with a `howl-approach` block and run it on their own judgement, and recorded native executors as later phases. This
phase (2) builds the first slice of that plan — the executors that need no worktrees — plus the live run card with a
Stop control. The non-intrusive policy stays: the executors add no approval dialogs of their own; the catalog and the
ask guidance already say when the agent should ask the user first (council of models is significant spend; genuine
choices and unknown preferences go to `ask_user`).

## Decision

- **One native tool, `run_approach`**, available wherever `task` is: PI sessions get it; a preset with an explicit
  `tools` list gets it when it lists `task` (the read-only preset does not); Copilot sessions do not get it, as they
  do not get `task`. Parameters: `pattern` — `builder-verifier`, `council-of-models` or `specialist-reviewers` — plus
  `reason` and the pattern's fields (`task`, `what`, `files`, `diff`, `model`, `verifier_model`, `effort`, `target`,
  `aspects`, `question`, `context`, `models`, `count`). Input is validated before a card exists; a refused call
  returns `Not started: …`.
- **Participants are quiet child sessions** spawned through the existing `spawnSubagent` machinery (normal sessions
  with events, usage/cost and stop handling; `quiet: true` adds no separate sub-agent card or `subagent.*` events —
  the run card lists them). They respect the existing sub-agent limits (depth and at most 3 at once; a busy cap is
  retried briefly). A participant that fails or is stopped is recorded as such while the others continue; no run
  hangs on one participant.
  - *builder-verifier*: with `task`, a builder sub-agent (developer preset, optional `model`/`effort`) runs first,
    then a **separate fresh** verifier sub-agent (code-reviewer preset, optional `verifier_model`) gets the task, the
    builder's reported summary and the files/diff — never the builder's hidden reasoning — inspects the real files
    and returns a verdict; without `task`, the verifier checks the `what`/`files`/`diff` given. The verdict is parsed
    from `VERDICT: APPROVE / APPROVE_WITH_CHANGES / REVISE` (`UNKNOWN` when missing); the result carries the builder
    summary and the verifier report.
  - *council-of-models*: picks 2–4 models (default 3) from different available families/backends (filling distinct
    refs when one family is all there is — e.g. the mock provider), or the explicit `models` named; one proposer
    sub-agent per model; proposals are anonymised as A/B/C with no model names; the proposer models vote in fresh
    sessions (`WINNER:` parsed); the tally and recommendation come back, with the real model names kept for the caller
    and the card. The calling agent synthesises the final design; the executor adds no approval dialog (council's
    significant spend is asked before calling, per the catalog). A failed proposer is skipped; if one proposal
    survives no vote is needed.
  - *specialist-reviewers*: one fresh code-reviewer sub-agent per aspect (default: security, edge cases, UX and
    user-visible behaviour, code simplicity, performance; up to 5), each given its lens and the target/files/diff;
    findings (`- [high|medium|low] path:line — problem — fix`, unstructured answers kept as one unknown finding) are
    merged, deduped and ordered by severity, with per-reviewer status returned.
- **The run is a persisted, live-updating timeline item** (`kind: 'approach-run'`): run id, pattern, reason, state
  (`running | done | failed | stopped | interrupted`), participants (role, label, detail/model, child id, live state,
  cost/tokens, summary), total spend, result, timestamps. It is appended and updated in place with the existing
  `timeline.item` event; final state is persisted, so reopening the session shows it. A restart marks a stale running
  run `interrupted` with the participants and result it had.
- **Stop semantics**: `POST /api/sessions/:id/approach-runs/:runId/stop` aborts the run's `AbortController`, which
  aborts its participant child sessions; the run settles `stopped` with partial results kept. Stopping the whole
  session or turn aborts its active runs the same way. The tool's own abort signal is linked too.
- **One live run card** (`ApproachRunCard.svelte`, in the session history like a sub-agent card): pattern title, state
  and elapsed time, reason, participant rows with live state/cost, total spend, the result (verdict and reports,
  council proposals/tally/recommendation, findings by severity) with long detail collapsible, and a kit `Button`
  **Stop** while running (tooltip from the kit, never a native `title`). It wraps at narrow widths and never overflows.
  The rule is in `docs/UX.md` §5.
- **Still later phases** (from ADR 0015, unchanged): the best-of-N executor (eval picks a unique winner, auto-applied,
  losers discarded, guards on tie/fail/error), parallel-lanes with worktrees, the super-team loop composition, and
  the prompt/tool-description verbatim-instruction work (verbatim stays instruction-based). (Phase 3 built best-of-n
  and parallel-lanes: see [`ADR-0018`](0018-worktree-orchestration-executors.md); super-team-loop and verbatim
  instruction wording remain later work.)

## Why / alternatives considered

Reusing `spawnSubagent` keeps participants normal child sessions (events, usage/cost, abort) with no second sub-agent
runtime; `quiet: true` avoids duplicating each participant as its own sub-agent card now that the run card shows them.
Council returns a recommendation instead of choosing and merging a winner itself: the calling agent is the
coordinator and must synthesise and explain the result; an automatic winner belongs to the later best-of-N executor.
Stop works through one `AbortController` per run, so the Stop button, a tool abort and stopping the session all end
the same way with partial results. The executors add no approval dialogs because the non-intrusive policy already
routes genuine choices, unknown preferences and significant spend through `ask_user` from the skill and catalog.
Rejected: a native best-of-N or worktree-based executor in this phase (needs winner/merge semantics of their own);
visible sub-agent cards per participant (noisy, duplicates the run card); a hidden run with no stop control (the user
asked for visibility and control).

## Consequences

- `run_approach` is unavailable to Copilot sessions (neither is `task`): they can still use the patterns with their
  own tools; adding it would need Copilot MCP support for sub-agents first.
- Participants count against the parent's sub-agent limit (3 at once); a run started while the parent has other
  sub-agents running waits briefly for a slot, and a busy cap beyond that marks the participant failed rather than
  hanging.
- The run card is one more timeline item kind; consumers that switch on item kinds ignore it unless they opt in, and
  `timeline.item` updates it in place.
- A later best-of-N, lanes or super-team executor extends this item/tool contract or adds its own; the advise/announce
  flow and the run card's visibility-and-stop rule stay.
