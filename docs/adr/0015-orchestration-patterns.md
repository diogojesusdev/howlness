# ADR-0015: Teach seven orchestration patterns from one catalog; agents choose and announce them, native executors come later

- **Status:** Accepted
- **Date:** 2026-12-19 (recorded; updated 2026-12-19 for the non-intrusive choose-and-announce flow)
- **Sources:** the user-approved phase-1 design and its 2026-12-19 corrections (non-intrusive: agents choose and announce; verbatim hand-off is instruction-based), built on the orchestration-patterns research (CS Dojo's "7 agent orchestration patterns backed by research"); `packages/protocol/src/orchestrationPatterns.ts`; `apps/engine/src/orchestrationSkill.ts`; `apps/engine/src/prompts.ts`; `apps/desktop/src/lib/rich.ts`, `components/rich/RichApproach.svelte`; [`docs/UX.md`](../UX.md) §5

## Context

The user asked howlness sessions to apply seven orchestration patterns — `builder-verifier`, `parallel-lanes`,
`best-of-n`, `council-of-models`, `specialist-reviewers`, `verbatim-instructions`, `super-team-loop` — when shaping
bigger work, and approved a phased design. The evidence behind the patterns includes a coordination tax: more agents
is not always better; independent, parallelizable parts scale while sequential work and simple tasks get slower and
less reliable with more hands on them. Before this change no session knew the patterns, and a model could either
ignore them or spawn several agents without telling the user what it was doing or why.

## Decision

**Phase 1 (built now) teaches the patterns; an agent uses one on its own judgement when the situation fits and announces it. There is no native executor yet.**

- **One deterministic catalog** in `@howlness/protocol` (`ORCHESTRATION_PATTERNS`, `ORCHESTRATION_PATTERN_IDS`,
  `COORDINATION_TAX`, `orchestrationPattern`, `orchestrationPatternExplanation`): each entry has a stable kebab id,
  title, one-line *what*, when it *fits*, when not to use it and its cost (*avoid*), and *how* howlness runs it with
  today's tools. Engine skill text and the desktop card both read it, so they cannot drift.
- **Every session learns it**: a built-in, non-opt-in `orchestration-patterns` skill generated from the catalog, plus
  a shared one-paragraph pointer in `prompts.ts` (`ORCHESTRATION_GUIDANCE`, composed for PI and Copilot alike) and a
  `howl-approach` entry in `RICH_GUIDANCE`. The pointer names no backend-specific tool; the capability detail names
  each skill's `SKILL.md` path so a Copilot session (the CLI loads its own skill folders, not howlness's builtin
  folder) can still read the skill after `list_capabilities`.
- **Choose, announce, run (non-intrusive)**: when a pattern clearly fits, the agent decides on its own judgement
  and writes one or more `howl-approach` blocks (`pattern: <id>`, `why: <one-line reason>`, optional plan/cost
  body) announcing the choice — not a request for approval — and then proceeds to run it with today's tools. Cheap,
  clearly fitting patterns (a fresh verifier or specialist reviewers after the work, a builder+verifier loop) need no
  approval step. `ask_user` is called only when the choice is genuinely the user's (competing designs they should
  choose between), when the agent does not know the session or repo preference (e.g. where a winner is applied), or
  when the cost or impact is clearly significant (an N-attempt best-of-N, several models or sessions, spawning
  worktrees) — deferring to the existing `ask_user` guidance rather than adding a mandatory gate. A missing or unknown
  pattern id is not a card: the block stays plain code or text with nothing lost.
- **The card's explanation is deterministic**: the reply shows a compact card with the catalog title and summary and
  the agent's own reason; the full explanation (what, fits, avoid/cost, how) comes only from the catalog, in the app's
  tooltip on hover or keyboard focus (no native `title`, no model-written explanation).
- **Later phases (agreed direction, not built yet)** land on top of this announce-and-run layer (phase 2 built
  builder-verifier, council-of-models, specialist-reviewers and run cards: see [`ADR-0017`](0017-orchestration-run-cards.md);
  phase 3 built best-of-n and parallel-lanes: see [`ADR-0018`](0018-worktree-orchestration-executors.md); phase 4 built
  the instruction-based verbatim hand-off and the super-team composition recipe: see [`ADR-0019`](0019-verbatim-handoff-and-super-team-loop.md)):
  - *council of models*: models from different families propose, vote anonymously, a coordinator synthesises, the
    user approves the outcome;
  - *best-of-N*: an automated eval picks a unique winner, which is applied automatically, the losers discarded, with
    guards for ties, failures and errors;
  - *parallel lanes*: independent lanes with isolated worktrees;
  - *verbatim instructions*: **instruction-based, not an automatic engine injection** of the user's last message.
    Phase 4 updates the Workspace Master / Change Master prompt (the shared `WORKSPACE_MASTER_PROMPT`), the ordinary
    session prompts and the delegation tool descriptions (`task`, `start_session`, `message_session`) to instruct
    agents to include the relevant user request(s) verbatim, quoted and attributed, alongside their own brief;
  - *super-team loop*: the composition of council → builder + verifier → specialist reviewers as one flow;
  - *run cards*: a pattern that is running shows as a card naming the pattern, its agents/models and its spend, with
    a **stop control** — visibility and control without asking the user for every pattern.

## Why / alternatives considered

A single protocol catalog keeps the skill an agent reads and the card the user sees from describing different
techniques. Teaching it as a skill plus a one-line prompt pointer keeps the base prompt small (the catalog and the
how-to live in the skill, loaded when needed) while every session still hears the rule. The deterministic tooltip
gives the user a trustworthy explanation independent of what the model wrote. Letting the agent choose and announce
keeps the feature non-intrusive: the user is not interrupted for cheap patterns, while `ask_user` is reserved for
genuine choices, unknown preferences and significant spend, and later run cards with a stop control give visibility
and control without a mandatory gate. Native executors were deferred because today's tools (`task` with
model/`read_only`/`background`, `start_session` with worktrees, `message_session`, `bash` tests/evals, `ask_user`,
presets) already run every pattern, and each executor (anonymous voting, winner application, lane merging) needs its
own design. Rejected: a mandatory approval step for every pattern (intrusive; cheap patterns need none); invisible
multi-agent work with no approach block or run card; a gate forbidding cheap patterns (a fresh verifier, specialist
reviewers, builder+verifier) to start on the agent's judgement; injecting the whole catalog into every prompt
(bloat); letting the model explain techniques in its own words on the card (nondeterministic); a separate UI copy of
the catalog (drift).

## Consequences

- Adding or changing a pattern is one catalog edit: the skill text, the prompt pointer's id list, the block parser's
  validation and the card's explanation all follow; tests cover the seven ids, non-empty fields and the deterministic
  explanation.
- `howl-approach` blocks in replies announce what the agent chose and is running; the card has no button and
  there is no run card or Stop control yet (later phases), so a pattern in flight is reported in the thread.
- Copilot sessions reach the skill through `list_capabilities` (which now shows every skill's path) and the shared
  pointer; the builtin skill is not auto-loaded into the Copilot CLI's own skill list (a documented gap, not a
  blocker).
- The verbatim hand-off is instruction-based: the skill already tells an agent to quote the user's own words when it
  delegates, and later prompts and tool descriptions make that systematic; the engine never injects the user's last
  message into a delegated prompt on its own.
- A later native executor supersedes this ADR or adds a new one for its own winner and merge rules; the rules here
  stay: agents choose and announce on their judgement, `ask_user` only for genuine choices, unknown preferences or
  significant spend, and run cards give visibility and a stop control.
