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
   session and report what was done. \`builder-verifier\`, \`council-of-models\` and \`specialist-reviewers\` have a native
   executor: call \`run_approach\` with the pattern and its fields — it shows a live run card with participants, spend,
   the result and a Stop button, and returns the result to you. The other four patterns run with your existing tools
   until their later phases. Cheap, clearly fitting patterns — a fresh verifier or specialist reviewers after the work,
   a builder+verifier loop — need no approval step.
4. **Ask the user with \`ask_user\` only when it is genuinely their call:** a choice between competing designs or
   approaches they should pick, a session or repo preference you do not know (e.g. where a winner is applied), or a
   clearly significant cost or impact (an N-attempt best-of-N, several models or sessions, spawning worktrees). Put
   your recommended option first with the concrete cost in the context; otherwise do not interrupt.

## The patterns

${patterns}

## Working principles

- Default to a single thread: independent, parallelizable parts scale, while sequential work and simple tasks get
  slower and less reliable with more hands on them.
- Announce the pattern you chose with the \`howl-approach\` block and proceed on your judgement; the user keeps control
  through the block and its tooltip, and a native run card carries the live progress, spend and a Stop button.
- Name the trigger you saw and state the cost honestly; keep the spend proportionate to the task.
- Today's tools: \`run_approach\` for the three native patterns (builder-verifier, council-of-models,
  specialist-reviewers), \`task\` for sub-agents (model, \`read_only\`, \`background\`), \`start_session\` with a worktree
  when branches must stay apart, \`message_session\` for hand-offs, \`bash\` for tests and evals, \`ask_user\` for every
  choice that is genuinely the user's.
- Keep the user's own words verbatim when you delegate: include the relevant user request(s), quoted and attributed,
  alongside your own brief — their constraints and acceptance criteria, not a paraphrase.
`;
}
