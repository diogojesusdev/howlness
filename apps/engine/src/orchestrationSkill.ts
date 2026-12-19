import { COORDINATION_TAX, ORCHESTRATION_PATTERNS, ORCHESTRATION_PATTERN_IDS } from '@howlness/protocol';

/**
 * The built-in `orchestration-patterns` skill: the seven orchestration patterns and how a session proposes one.
 * Everything about the patterns comes from the protocol catalog, so the skill an agent reads and the card the user
 * sees in a `howl-approach` block can never describe different techniques.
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
bigger task — check this list for a pattern that clearly fits. Propose; the user chooses.

1. **Check the fit.** Pick the one pattern (or a short composition) whose trigger signals match this task. If none
   clearly fits, stay in this single thread and do the work directly — say nothing about patterns.
2. **Write a \`howl-approach\` block** in your reply for each approach you propose, so the user sees the pattern and
   your reason as a card. Fence lines alone on their lines:

   \`\`\`howl-approach
   pattern: builder-verifier
   why: One line on why this pattern fits this task.
   ---
   Optional: the concrete plan and what it costs (agents, models, rounds, time).
   \`\`\`

   Valid \`pattern\` ids: ${ids}. A missing or unknown id is not rendered as a card: it stays plain code or text.
3. **Ask the user with \`ask_user\`.** Put the choices with your recommended one first, and the concrete cost in the
   context (how many sub-agents, sessions or models, and what extra time or tokens). Spawn no sub-agents, extra
   sessions or several models until the user chooses a pattern.
4. **Run the chosen pattern with the tools you have today** (see "How howlness runs it today" under each pattern),
   verify the result in this session, and report what was done. There is no separate orchestration executor yet.

## The patterns

${patterns}

## Working principles

- Default to a single thread: independent, parallelizable parts scale, while sequential work and simple tasks get
  slower and less reliable with more hands on them.
- Name the trigger you saw and state the cost before asking; if the user says no, continue in this thread.
- Today's tools: \`task\` for sub-agents (model, \`read_only\`, \`background\`), \`start_session\` with a worktree when
  branches must stay apart, \`message_session\` for hand-offs, \`bash\` for tests and evals, \`ask_user\` for every
  choice that is the user's.
- Keep the user's own words verbatim when you delegate: carry their constraints and acceptance criteria, not a
  paraphrase.
`;
}
