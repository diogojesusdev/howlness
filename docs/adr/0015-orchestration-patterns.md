# ADR-0015: Teach and propose seven orchestration patterns from one catalog; native executors come in later phases

- **Status:** Accepted
- **Date:** 2026-12-19 (recorded)
- **Sources:** the user-approved phase-1 design (2026-12-19), built on the orchestration-patterns research (CS Dojo's "7 agent orchestration patterns backed by research"); `packages/protocol/src/orchestrationPatterns.ts`; `apps/engine/src/orchestrationSkill.ts`; `apps/engine/src/prompts.ts`; `apps/desktop/src/lib/rich.ts`, `components/rich/RichApproach.svelte`; [`docs/UX.md`](../UX.md) §5

## Context

The user asked howlness sessions to apply seven orchestration patterns — `builder-verifier`, `parallel-lanes`,
`best-of-n`, `council-of-models`, `specialist-reviewers`, `verbatim-instructions`, `super-team-loop` — when shaping
bigger work, and approved a phased design. The evidence behind the patterns includes a coordination tax: more agents
is not always better; independent, parallelizable parts scale while sequential work and simple tasks get slower and
less reliable with more hands on them. Before this change no session knew the patterns, and a model could either
ignore them or spawn several agents without asking.

## Decision

**Phase 1 (built now) teaches the patterns and proposes one, with consent; there is no native executor yet.**

- **One deterministic catalog** in `@howlness/protocol` (`ORCHESTRATION_PATTERNS`, `ORCHESTRATION_PATTERN_IDS`,
  `COORDINATION_TAX`, `orchestrationPattern`, `orchestrationPatternExplanation`): each entry has a stable kebab id,
  title, one-line *what*, when it *fits*, when not to use it and its cost (*avoid*), and *how* howlness runs it with
  today's tools. Engine skill text and the desktop card both read it, so they cannot drift.
- **Every session learns it**: a built-in, non-opt-in `orchestration-patterns` skill generated from the catalog, plus
  a shared one-paragraph pointer in `prompts.ts` (`ORCHESTRATION_GUIDANCE`, composed for PI and Copilot alike) and a
  `howl-approach` entry in `RICH_GUIDANCE`. The pointer names no backend-specific tool; the capability detail names
  each skill's `SKILL.md` path so a Copilot session (the CLI loads its own skill folders, not howlness's builtin
  folder) can still read the skill after `list_capabilities`.
- **Propose, then ask**: when a pattern clearly fits, the agent writes one or more `howl-approach` blocks
  (`pattern: <id>`, `why: <one-line reason>`, optional plan/cost body), then calls `ask_user` with the recommended
  option first and the concrete cost in the context. It spawns no sub-agents, extra sessions or several models until
  the user picks; otherwise it stays in a single thread. A missing or unknown pattern id is not a card: the block
  stays plain code or text with nothing lost.
- **The card's explanation is deterministic**: the reply shows a compact card with the catalog title and summary and
  the agent's own reason; the full explanation (what, fits, avoid/cost, how) comes only from the catalog, in the app's
  tooltip on hover or keyboard focus (no native `title`, no model-written explanation).
- **Later phases (agreed direction, not built yet)** add native executors on top of this consent and advice layer:
  - *council of models*: models from different families propose, vote anonymously, a coordinator synthesises, the
    user approves the outcome;
  - *best-of-N*: an automated eval picks a unique winner, which is applied automatically, the losers discarded, with
    guards for ties, failures and errors;
  - *parallel lanes*: independent lanes with isolated worktrees;
  - *verbatim instructions*: the user's exact words carried automatically by delegated prompts;
  - *super-team loop*: the composition of council → builder + verifier → specialist reviewers as one flow.

## Why / alternatives considered

A single protocol catalog keeps the skill an agent reads and the card the user sees from describing different
techniques. Teaching it as a skill plus a one-line prompt pointer keeps the base prompt small (the catalog and the
how-to live in the skill, loaded when needed) while every session still hears the rule. The deterministic tooltip
gives the user a trustworthy explanation independent of what the model wrote; consent via `ask_user` makes the
coordination tax an explicit choice instead of silent spending. Native executors were deferred because today's tools
(`task` with model/`read_only`/`background`, `start_session` with worktrees, `message_session`, `bash` tests/evals,
`ask_user`, presets) already run every pattern, and each executor (anonymous voting, winner application, lane
merging) needs its own design and approval. Rejected: injecting the whole catalog into every prompt (bloat);
letting the model explain techniques in its own words on the card (nondeterministic); auto-spawning a pattern whenever
a model thought it fit (no consent, against the coordination tax); a separate UI copy of the catalog (drift).

## Consequences

- Adding or changing a pattern is one catalog edit: the skill text, the prompt pointer's id list, the block parser's
  validation and the card's explanation all follow; tests cover the seven ids, non-empty fields and the deterministic
  explanation.
- `howl-approach` blocks in replies propose only; there is no button on the card yet, because nothing can run natively.
- Copilot sessions reach the skill through `list_capabilities` (which now shows every skill's path) and the shared
  pointer; the builtin skill is not auto-loaded into the Copilot CLI's own skill list (a documented gap, not a
  blocker).
- A later native executor supersedes this ADR or adds a new one for its own approval, winner and merge rules; the
  advise-and-consent rule here (never auto-spawn multi-agent work) stays.
