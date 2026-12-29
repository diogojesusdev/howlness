import { COORDINATION_TAX, ORCHESTRATION_PATTERNS, ORCHESTRATION_PATTERN_IDS } from '@howlness/protocol';

/**
 * The built-in `orchestration-patterns` skill: the seven orchestration patterns and how a session chooses, announces
 * and runs one. Everything about the patterns comes from the protocol catalog, so the skill an agent reads and the
 * card the user sees in a `howl-approach` block can never describe different techniques.
 */
export function orchestrationPatternsSkill(): string {
  const ids = ORCHESTRATION_PATTERN_IDS.map((id) => `\`${id}\``).join(', ');
  const patterns = ORCHESTRATION_PATTERNS.map((pattern) => [
    `### \`${pattern.id}\` — ${pattern.title}`,
    `- **What it is:** ${pattern.what}`,
    `- **When it fits:** ${pattern.fits}`,
    `- **When not to use / cost:** ${pattern.avoid}`,
    `- **How howlness runs it today:** ${pattern.how}`,
  ].join('\n')).join('\n\n');
  return `# Orchestration patterns

${COORDINATION_TAX}

## When to reach for a pattern

Before non-trivial design, delegation, verification or review work — and whenever the user asks how to approach a
bigger task — check this list for a pattern that clearly fits. Use it on your own judgement and tell the user; do not
ask for permission every time.

1. **Check the fit.** Pick the one pattern (or a short composition) whose trigger signals match this task. If none
   clearly fits, stay in this single thread and do the work directly — say nothing about patterns.
2. **Announce it with a \`howl-approach\` block** in your reply before (or as) you start, so the user sees which
   pattern you chose and why, and the card's tooltip explains the technique. Fence lines alone on their lines:

   \`\`\`howl-approach
   pattern: builder-verifier
   why: One line on why this pattern fits this task.
   ---
   Optional: the concrete plan and what it costs (agents, models, rounds, time).
   \`\`\`

   Valid \`pattern\` ids: ${ids}. A missing or unknown id is not rendered as a card: it stays plain code or text.
3. **Go ahead and run it** (see "How howlness runs it today" under each pattern), then verify the result in this
   session and report what was done. \`builder-verifier\`, \`parallel-lanes\`, \`best-of-n\`, \`council-of-models\` and
   \`specialist-reviewers\` have a native executor: call \`run_approach\` with the pattern and its fields — it shows a
   live run card with participants, spend, the result and a Stop button, and returns the result to you. Cheap, clearly
   fitting patterns — a fresh verifier or specialist reviewers after the work, a builder+verifier loop — need no approval step. The two worktree-backed patterns need the session folder to be a git repository with a clean working
   tree: \`best-of-n\` also needs a deterministic \`eval\` command (exit 0 = pass), runs 2-3 attempts in isolated
   worktrees, applies a unique passing attempt to the base working tree as uncommitted changes and removes the
   worktrees; \`parallel-lanes\` runs 2-4 disjoint lanes in isolated worktrees and applies them together only when every
   lane succeeds and the diffs apply cleanly. When a run ends **Needs attention** (a tie, no passing attempt, an eval
   timeout/error, a failed participant, a dirty/moved base or a lane conflict), nothing was applied and the attempt/lane
   worktrees are kept: read the card comparison and the kept worktree/branch paths, then resolve it yourself or ask the
   user; do not discard the kept worktrees blindly. \`verbatim-instructions\` is an instruction rule applied in every
   delegation brief and message (see its pattern below); \`super-team-loop\` is the agent's composition recipe over the
   native executors (announce it and ask the user before spawning the team, then council-of-models → builder-verifier or
   best-of-n → specialist-reviewers, looping until the verifier approves and reviewers have no blocking findings).
4. **Ask the user only when it is genuinely their call:** a choice between competing designs or
   approaches they should pick, a session or repo preference you do not know (e.g. where a winner is applied), or a
   clearly significant cost or impact (an N-attempt best-of-N, several models or sessions, spawning worktrees, a
   super-team loop). Put your recommended option first with the concrete cost in the context; otherwise do not
   interrupt. Best-of-n is significant spend and should be asked about before running; state the per-lane cost of
   parallel lanes too.

## The patterns

${patterns}

## Working principles

- Split independent, parallelizable parts across agents; sequential work and simple tasks get slower and less
  reliable with more hands on them, so they stay in one thread.
- Announce the pattern you chose with the \`howl-approach\` block and proceed on your judgement; the user keeps control
  through the block and its tooltip, and a native run card carries the live progress, spend and a Stop button.
- Name the trigger you saw and state the cost honestly; keep the spend proportionate to the task.
- Today's tools: \`run_approach\` for the five native patterns (builder-verifier, parallel-lanes, best-of-n,
  council-of-models, specialist-reviewers), \`task\` for sub-agents (model, \`read_only\`, \`background\`),
  \`start_session\` with a worktree when branches must stay apart, \`message_session\` for hand-offs, \`bash\` for tests
  and evals, and asking the user for every choice that is genuinely theirs (with the ask tool when you have it). Verbatim hand-off is an instruction rule in
  those prompts and tool descriptions; the super-team loop is the composition recipe above, not a separate tool.
- Worktree-backed patterns (best-of-n, parallel-lanes) only act on a clean git base: uncommitted work is never
  mixed in automatically. A Needs attention run means nothing was applied; the kept worktrees and branches are the
  comparison to resolve or re-run from.
- Keep the user's own words verbatim when you delegate — lead to worker (\`task\`, \`start_session\`,
  \`message_session\`) and worker to sub-agent: quote the relevant user request(s) and attribute them (e.g.
  The user asked, verbatim: "…"), sending an instruction your own parent gave you verbatim too. The brief still stands
  on its own (goal, context, files, constraints, definition of done) beside the quote, and any files, quotes or
  attachments the worker cannot see are named explicitly next to the exact words; never rely on a paraphrase.
`;
}
