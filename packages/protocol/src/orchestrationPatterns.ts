/**
 * Orchestration patterns: seven ways a session can shape bigger work with more than one agent or model, from the
 * orchestration-patterns research the feature is based on. This catalog is the one source of truth, read by the
 * built-in `orchestration-patterns` skill (engine) and by the `howl-approach` rich block (desktop), so what an agent
 * is taught and what the card explains to the user can never drift. See `docs/adr/0015-orchestration-patterns.md` and
 * `docs/adr/0017-orchestration-run-cards.md`, `docs/adr/0018-worktree-orchestration-executors.md` and
 * `docs/adr/0019-verbatim-handoff-and-super-team-loop.md`: agents choose and announce a pattern; five have a native
 * `run_approach` executor today (three single-session patterns and the two worktree-backed ones), `verbatim-instructions`
 * is an instruction rule carried by the prompts and delegation tool descriptions, and `super-team-loop` is the
 * agent's composition recipe over the native executors.
 */

export type OrchestrationPatternId =
  | 'builder-verifier'
  | 'parallel-lanes'
  | 'best-of-n'
  | 'council-of-models'
  | 'specialist-reviewers'
  | 'verbatim-instructions'
  | 'super-team-loop';

/** The patterns the native `run_approach` executor can run today (phase 2 and the worktree-backed phase 3). */
export type ApproachPatternId = 'builder-verifier' | 'parallel-lanes' | 'best-of-n' | 'council-of-models' | 'specialist-reviewers';

export const APPROACH_PATTERN_IDS: readonly ApproachPatternId[] = ['builder-verifier', 'parallel-lanes', 'best-of-n', 'council-of-models', 'specialist-reviewers'];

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
    how: 'Call `run_approach` with `pattern: "builder-verifier"`. With a `task`, the engine spawns a fresh builder sub-agent (developer preset) and then a separate verifier sub-agent (code-reviewer preset, fresh context, given the task and what the builder reported) that inspects the real files and returns a verdict; without a task (work already done), pass `what` was done and the `files` or `diff` so the verifier checks that directly. It returns the builder summary, the verifier verdict (APPROVE / APPROVE_WITH_CHANGES / REVISE) and its findings; the run card shows live progress and a Stop button.',
  },
  {
    id: 'parallel-lanes',
    title: 'Parallel lanes',
    what: 'Split the work into clean, disjoint lanes that independent agents run in parallel, then integrate them.',
    fits: 'Parts that touch different files and do not depend on each other (separate modules or packages, docs beside code, independent tasks), each ownable by one agent.',
    avoid: 'Sequential or overlapping work (one part deciding another\'s design, shared files or one build that must stay green). Merges, duplicated context and the user\'s attention are the cost, and it grows with every lane.',
    how: 'Call `run_approach` with `pattern: "parallel-lanes"` and 2-4 `lanes` (each a short `name`, a `task` and optional `area` / `files` hints). Each lane gets a fresh worktree from the session\'s clean base and a developer sub-agent; the lanes run in parallel and must cover disjoint areas. When every lane succeeds and their diffs apply cleanly together, all changes are applied to the base working tree as uncommitted edits and the lane worktrees are removed; a failed lane, conflict, dirty/moved base or anything unsafe applies nothing and keeps the lane worktrees/branches on a Needs attention run card for you to resolve. The base must be a git repository with a clean working tree.',
  },
  {
    id: 'best-of-n',
    title: 'Best of N',
    what: 'Run several independent attempts at the same task and let an automated evaluation pick the winner.',
    fits: 'A cheap automatic way to score attempts (tests, a benchmark, a scripted check or a rubric) and room for several plausible approaches, where one attempt might get stuck.',
    avoid: 'No automated evaluation (picking by taste is not best-of-N), expensive or tool-heavy tasks, or work with one obvious answer. Cost is N attempts plus the evaluation; with more than one or two attempts that is significant spend, so state it in the approach block and ask the user first.',
    how: 'Call `run_approach` with `pattern: "best-of-n"`, the `task` (what each attempt does), `eval` (a deterministic shell command run in each attempt worktree; exit 0 = pass) and optional `attempts` (2-3, default 2), `model`, `effort` or `eval_timeout`. Each attempt runs in its own fresh worktree from the session\'s clean git base; exactly one passing attempt is applied to the base working tree as uncommitted changes and all attempt worktrees/branches are removed. A tie, no passes, an eval timeout/error, a failed participant, a dirty/moved base or an unsafe apply applies nothing and keeps the worktrees/branches on a Needs attention card with the comparison. The base must be a git repository with a clean working tree, and a real automatic eval is required.',
  },
  {
    id: 'council-of-models',
    title: 'Council of models',
    what: 'Different model families propose solutions, vote anonymously on the proposals, and one coordinator synthesises the best ideas.',
    fits: 'Open design, architecture or strategy questions with real trade-offs, where diverse perspectives help and no single model reliably wins.',
    avoid: 'Mechanical or correctness-checked tasks. Models from one family give correlated answers, and N proposals plus N votes is a significant spend: state it in the approach block and ask the user before running several models.',
    how: 'Call `run_approach` with `pattern: "council-of-models"`, the `question` and optional `context`, `models` (2-4 explicit refs) or `count`: it picks models from different available families/backends (2-3 by default), spawns one proposer sub-agent per model, anonymises the proposals as A/B/C with no model names, has the proposer models vote on them, tallies the votes and returns the proposals with their real model names, the anonymous tally and a recommendation. You synthesise the final design in your reply; the run card shows the models, proposals, votes, spend and a Stop button. Council is significant spend: ask the user first per the coordination tax.',
  },
  {
    id: 'specialist-reviewers',
    title: 'Specialist reviewers',
    what: 'One reviewer per aspect — security, edge cases, UX, simplicity, performance — instead of one general reviewer.',
    fits: 'Changes where several quality dimensions matter or the risk is high: security, user-facing behaviour, performance, tricky edge cases.',
    avoid: 'Trivial changes and low-risk edits. Overlapping aspects repeat comments, too many reviewers add noise, and cost grows with each reviewer.',
    how: 'Call `run_approach` with `pattern: "specialist-reviewers"`, the `target` to review (or `files`/`diff`) and optional `aspects` (default: security, edge cases, UX and user-visible behaviour, code simplicity, performance): it spawns one fresh reviewer sub-agent per aspect (code-reviewer preset), merges and dedupes their findings, orders them by severity and returns the consolidated report with per-reviewer status; the run card shows live progress, the findings and a Stop button.',
  },
  {
    id: 'verbatim-instructions',
    title: 'Verbatim instructions',
    what: 'A coordinator hands the user\'s exact words to whoever does the work, not a paraphrase of them.',
    fits: 'Every delegation whose wording carries constraints, scope boundaries, tone or acceptance criteria, especially multi-step hand-offs.',
    avoid: 'Nothing to avoid: this is how to delegate, not a reason to add agents. Keep the prompt tight, but never replace the user\'s requirements with your summary.',
    how: 'Apply this as an instruction rule in every brief or message that delegates work — `task`, `start_session`, `message_session`, and a session\'s own brief to a sub-agent — not an automatic engine injection. Quote the relevant user request(s) verbatim, quoted and attributed (e.g. The user asked, verbatim: "…") alongside your framing: the brief still stands on its own (goal, context, files, constraints, definition of done) and the quote preserves the user\'s exact requirements. Choose the relevant request(s); when a lead works from an instruction its parent session gave it, pass that instruction verbatim too; when the message carried quotes, attachments or file references the worker cannot see, name those files and quotes explicitly next to the exact words. Never replace the user\'s requirements with your own paraphrase.',
  },
  {
    id: 'super-team-loop',
    title: 'Super-team loop',
    what: 'A full loop for big work: a council decides the design, a builder and verifier implement and check it, specialist reviewers review it, and the team loops until clean.',
    fits: 'Large or high-stakes changes where both the design and the quality bar justify a full team.',
    avoid: 'Small or simple tasks: this composes every other pattern, so it costs the most time, tokens and context, and it is not for sequential fixes one agent can do.',
    how: 'Run it as the agent\'s composition over the native `run_approach` executors, not a separate tool: announce `super-team-loop` with a howl-approach block and, because it spawns a team and several runs, ask the user first and state the plan and cost. Then: (1) `council-of-models` on the design question through `run_approach`; synthesise the chosen design in this session. (2) Build it with `builder-verifier` (give it a `task` in this session\'s working tree) or `best-of-n` when a deterministic `eval` fits the task (clean git base; the winner is applied uncommitted). (3) `specialist-reviewers` on the result through `run_approach`. (4) Loop back with a fix round (another `builder-verifier` task or `best-of-n`) and re-verify/re-review until the verifier verdict is APPROVE and reviewers report no blocking (high-severity) findings; stop at your cost/round cap and report what remains. It composes several native runs and agents (possibly worktrees), so it is the most expensive pattern.',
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
