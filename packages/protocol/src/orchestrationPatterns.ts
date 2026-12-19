/**
 * Orchestration patterns: seven ways a session can shape bigger work with more than one agent or model, from the
 * orchestration-patterns research the feature is based on. This catalog is the one source of truth, read by the
 * built-in `orchestration-patterns` skill (engine) and by the `howl-approach` rich block (desktop), so what an agent
 * is taught and what the card explains to the user can never drift. See `docs/adr/0015-orchestration-patterns.md`:
 * phase 1 only teaches and proposes the patterns (the agent runs a chosen one with its existing tools).
 */

export type OrchestrationPatternId =
  | 'builder-verifier'
  | 'parallel-lanes'
  | 'best-of-n'
  | 'council-of-models'
  | 'specialist-reviewers'
  | 'verbatim-instructions'
  | 'super-team-loop';

export interface OrchestrationPattern {
  /** Stable kebab-case id used in a `howl-approach` block's `pattern:` key. */
  id: OrchestrationPatternId;
  /** Short human name shown on the card and in the skill. */
  title: string;
  /** One line: what the pattern is. */
  what: string;
  /** When the pattern clearly fits: the trigger signals to look for. */
  fits: string;
  /** When not to use it, and what it costs. */
  avoid: string;
  /** How howlness runs it today with the tools a session already has. */
  how: string;
}

/**
 * The principle every session hears before any pattern: more agents is not always better. Independent parts scale;
 * sequential work and simple tasks get slower, costlier and less reliable with more hands on them. The agent uses a
 * pattern on its own judgement when a trigger clearly fits, announces it, and asks the user only for genuine choices,
 * unknown preferences or significant spend.
 */
export const COORDINATION_TAX =
  'More agents is not always better. Independent parts scale; sequential work and simple tasks get slower, costlier '
  + 'and less reliable with more hands on them, because every extra agent, model call or round of voting adds cost, '
  + 'latency and context that has to be coordinated. Default to a single thread: use a pattern only when a trigger '
  + 'clearly fits this task, state what it costs and why it is worth it, and choose it on your own judgement. Ask the '
  + 'user only when the choice is genuinely theirs, you do not know their preference, or the cost is significant.';

export const ORCHESTRATION_PATTERNS: readonly OrchestrationPattern[] = [
  {
    id: 'builder-verifier',
    title: 'Builder and verifier',
    what: 'One agent builds the change; a separate, fresh-context verifier checks it against the brief and its checks.',
    fits: 'Changes with clear acceptance criteria (tests, lint, typecheck or a rubric) where the builder grading its own work would be too generous.',
    avoid: 'A one-line change whose checks already run in the same thread. Each verifier is another session and context, and a vague brief gives it nothing solid to verify against.',
    how: 'Build in this session (or a `start_session`), then hand the diff, the original brief and the acceptance criteria to a fresh `task` sub-agent with `read_only: true` and `background: true`; it runs the checks with `bash` and reports, and you fix what it finds and verify again.',
  },
  {
    id: 'parallel-lanes',
    title: 'Parallel lanes',
    what: 'Split the work into clean, disjoint lanes that independent agents run in parallel, then integrate them.',
    fits: 'Parts that touch different files and do not depend on each other (separate modules or packages, docs beside code, independent tasks), each ownable by one agent.',
    avoid: 'Sequential or overlapping work (one part deciding another\'s design, shared files or one build that must stay green). Merges, duplicated context and the user\'s attention are the cost, and it grows with every lane.',
    how: 'Brief each lane with its files and "do not touch" boundaries; run `task` sub-agents (or `start_session` in its own worktree when branches must stay apart) in parallel, then integrate and run the checks in this session.',
  },
  {
    id: 'best-of-n',
    title: 'Best of N',
    what: 'Run several independent attempts at the same task and let an automated evaluation pick the winner.',
    fits: 'A cheap automatic way to score attempts (tests, a benchmark, a scripted check or a rubric) and room for several plausible approaches, where one attempt might get stuck.',
    avoid: 'No automated evaluation (picking by taste is not best-of-N), expensive or tool-heavy tasks, or work with one obvious answer. Cost is N attempts plus the evaluation; with more than one or two attempts that is significant spend, so state it in the approach block and ask the user first.',
    how: 'Give each `task` sub-agent (or `start_session` in a worktree) the same brief with its own isolated copy of the work; score each result with a `bash` eval or test script agreed before starting, keep the best one and discard the rest, and report the scores.',
  },
  {
    id: 'council-of-models',
    title: 'Council of models',
    what: 'Different model families propose solutions, vote anonymously on the proposals, and one coordinator synthesises the best ideas.',
    fits: 'Open design, architecture or strategy questions with real trade-offs, where diverse perspectives help and no single model reliably wins.',
    avoid: 'Mechanical or correctness-checked tasks. Models from one family give correlated answers, and N proposals plus N votes is a significant spend: state it in the approach block and ask the user before running several models.',
    how: 'Run proposal `task` sub-agents with different `model`s and presets on the same brief; send the proposals back anonymised (shuffled, labelled A/B/C with no model names) for votes; have a coordinator (this session or a `task`) synthesise the winner with the best ideas from the rest.',
  },
  {
    id: 'specialist-reviewers',
    title: 'Specialist reviewers',
    what: 'One reviewer per aspect — security, edge cases, UX, simplicity, performance — instead of one general reviewer.',
    fits: 'Changes where several quality dimensions matter or the risk is high: security, user-facing behaviour, performance, tricky edge cases.',
    avoid: 'Trivial changes and low-risk edits. Overlapping aspects repeat comments, too many reviewers add noise, and cost grows with each reviewer.',
    how: 'After the work, start one `task` sub-agent per aspect with `read_only: true` and `background: true` (or the `code-reviewer` preset), each given one lens and the diff or brief; merge duplicates in this session and fix or report each finding.',
  },
  {
    id: 'verbatim-instructions',
    title: 'Verbatim instructions',
    what: 'A coordinator hands the user\'s exact words to whoever does the work, not a paraphrase of them.',
    fits: 'Every delegation whose wording carries constraints, scope boundaries, tone or acceptance criteria, especially multi-step hand-offs.',
    avoid: 'Nothing to avoid: this is how to delegate, not a reason to add agents. Keep the prompt tight, but never replace the user\'s requirements with your summary.',
    how: 'Quote the relevant user request(s) verbatim, quoted and attributed, in the `task`, `start_session` or `message_session` prompt, then say which part the delegate owns and what done means; do not rewrite requirements into your own assumptions.',
  },
  {
    id: 'super-team-loop',
    title: 'Super-team loop',
    what: 'A full loop for big work: a council decides the design, a builder and verifier implement and check it, specialist reviewers review it, and the team loops until clean.',
    fits: 'Large or high-stakes changes where both the design and the quality bar justify a full team.',
    avoid: 'Small or simple tasks: this composes every other pattern, so it costs the most time, tokens and context, and it is not for sequential fixes one agent can do.',
    how: 'With today\'s tools: council-of-models for the design, build in this session or a `start_session` worktree, a fresh-context verifier `task`, specialist-reviewer `task`s, then fix and repeat until clean. It spawns several agents and worktrees, a significant spend: state the plan and cost in the approach block and ask the user before spawning the team.',
  },
];

/** The ids in catalog order, for the skill, the prompt pointer and the block parser. */
export const ORCHESTRATION_PATTERN_IDS: readonly OrchestrationPatternId[] = ORCHESTRATION_PATTERNS.map((pattern) => pattern.id);

const BY_ID = new Map<string, OrchestrationPattern>(ORCHESTRATION_PATTERNS.map((pattern) => [pattern.id, pattern]));

/** The catalog entry for `id` (trimmed, case-insensitive), or null when it is missing or unknown. */
export function orchestrationPattern(id: string | null | undefined): OrchestrationPattern | null {
  const key = String(id ?? '').trim().toLowerCase();
  return BY_ID.get(key) ?? null;
}

/** The deterministic full explanation of a pattern: what it is, when it fits, when not and its cost, how to run it. */
export function orchestrationPatternExplanation(pattern: OrchestrationPattern): string {
  return [
    pattern.what,
    `When it fits: ${pattern.fits}`,
    `When not to use / cost: ${pattern.avoid}`,
    `How to run it: ${pattern.how}`,
  ].join('\n');
}
