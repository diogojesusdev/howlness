import { HOOK_DEFAULTS, hookVarToken as v, validateHook, type HookDefinition, type HookInfo, type HookTag } from '@howlness/protocol';

/** A shipped hook: a hook definition plus its id and who it is for. Every one starts on. */
interface Shipped extends Partial<HookDefinition> {
  id: string;
  name: string;
  tag: HookTag;
  description: string;
  triggers: HookDefinition['triggers'];
  actions: HookDefinition['actions'];
}

/**
 * The hooks howlness ships (docs/AGENTIC-HOOKS.md §9.6). They are listed under Configure → Hooks → Howlness, all on
 * until the user switches one off; a user hook with the same id replaces the shipped one.
 */
const SHIPPED: Shipped[] = [
  {
    id: 'secret-guard',
    name: 'Secret guard',
    tag: 'any session',
    description: 'Refuses write, edit or shell calls that put a real key or token in a file or command. Local testing (localhost, dev servers, mock keys) is allowed.',
    triggers: [{ on: 'before-tool-call', tools: ['write', 'edit', 'bash', 'powershell', 'create'] }],
    actions: ['deny'],
    runAs: 'oneshot',
    prompt: [
      'A tool call is about to run. Refuse it only when it writes, prints or sends a real secret: an API key, a token,',
      'a password or a private key, in a file, a command or a request. Placeholders, examples, test fixtures and',
      'environment variable names are fine.',
      '',
      'Credentials that only exist for local testing are fine too, even when they look random: a request to a service on',
      'this machine (localhost, 127.0.0.1, [::1], *.localhost, *.test), the throwaway token a dev server prints when it',
      'starts, a mock or fake provider key, a token in a local dev or test data folder. A random-looking string is not',
      'proof of a real secret by itself. Refuse when it is meant for a real remote service (a cloud or SaaS API, a',
      'production host, a real account), or is a private key or a personal password.',
      '',
      `Tool: ${v('tool.name')}`,
      `Arguments: ${v('tool.args')}`,
      '',
      'When it leaks a secret, answer "deny" with a one-line reason that names the kind of secret (never repeat any part of it).',
      'Otherwise answer "none".',
    ].join('\n'),
  },
  {
    id: 'no-force-push',
    name: 'No force push',
    tag: 'coding',
    description: 'Refuses git push --force or -f; suggests --force-with-lease or asking you.',
    triggers: [{ on: 'git-before-push', textMatches: '(^|\\s)(--force|-f)(\\s|$)' }],
    actions: ['deny'],
    runAs: 'inline',
    reason: 'Force pushes are off here. Push without --force, use --force-with-lease if you must, or ask the user to push.',
  },
  {
    id: 'run-tests-after-edits',
    name: 'Run tests after edits',
    tag: 'coding',
    description: 'After a source file changes, reminds the agent to run the tests that cover it before finishing.',
    triggers: [{ on: 'file-changed' }],
    actions: ['inject-context'],
    runAs: 'inline',
    frequency: 'once-per-turn',
    context: `You changed ${v('tool.paths')}. Before you say the work is done, run the tests that cover it (the narrowest command that does) and fix what fails.`,
  },
  {
    id: 'keep-tasks-ticked',
    name: 'Keep tasks.md ticked',
    tag: 'openspec',
    description: 'During apply, after code edits, reminds the agent to tick finished tasks in the change\'s tasks.md.',
    triggers: [{ on: 'file-changed' }],
    actions: ['inject-context'],
    runAs: 'inline',
    frequency: 'once-per-turn',
    context: 'If this work follows an OpenSpec change, tick each finished task in its tasks.md (openspec/changes/<change>/tasks.md) as soon as it is done.',
  },
  {
    id: 'verify-before-done',
    name: 'Verify before done',
    tag: 'coding',
    description: 'If files changed: did you build and test what you changed? Say what you did not verify.',
    triggers: [{ on: 'before-agent-output' }],
    actions: [],
    runAs: 'self-check',
    prompt: 'Before you finish: if you changed files, did you build and test what you changed? If not, do it now. Then write your final answer in full, as if for the first time, and say plainly what you did not verify. Do not answer this note on its own ("done", "fixed the wording above"): the user reads your last message and must get the complete answer from it.',
  },
  {
    id: 'answer-matches-the-spec',
    name: 'Answer matches the spec',
    tag: 'openspec',
    description: 'In apply and verify sessions, checks the work against the change\'s specs; may send it back once.',
    triggers: [{ on: 'before-agent-output' }],
    when: { textMatches: '(?i)openspec|spec|tasks\\.md' },
    actions: ['redo'],
    runAs: 'context-check',
    maxRedo: 1,
    prompt: [
      'The agent says it is done with work on an OpenSpec change. Using the conversation, check whether its answer',
      'covers what the change\'s specs and tasks ask for.',
      '',
      `Its answer: ${v('reply')}`,
      '',
      'If something the spec requires is clearly missing or wrong, answer "redo" with the gaps in "text".',
      'If it covers the spec, or you cannot tell, answer "none".',
    ].join('\n'),
  },
  {
    id: 'review-diff-before-commit',
    name: 'Review the diff before commit',
    tag: 'coding',
    description: 'A small model scans the staged diff for debug leftovers, secrets and unrelated changes; may refuse.',
    triggers: [{ on: 'git-before-commit' }],
    actions: ['deny'],
    runAs: 'oneshot',
    prompt: [
      'The agent is about to commit. Read the changes and refuse the commit only when they contain one of these:',
      '- debug leftovers (console.log, print debugging, commented-out blocks, TODO hacks added in this change);',
      '- a real secret (key, token, password);',
      '- changes that clearly have nothing to do with the rest.',
      '',
      `Command: ${v('tool.command')}`,
      `Changes: ${v('diff')}`,
      '',
      'When you refuse, answer "deny" with a short reason naming the files. Otherwise answer "none".',
    ].join('\n'),
  },
  {
    id: 'validate-the-change',
    name: 'Validate the change',
    tag: 'openspec',
    description: 'Runs openspec validate on the change and hands the agent any errors.',
    triggers: [{ on: 'openspec-after-step', steps: ['propose', 'apply', 'verify'] }],
    actions: ['run-command', 'inject-context'],
    runAs: 'inline',
    command: `openspec validate ${v('change')}`,
    context: `openspec validate said:\n${v('command.output')}`,
  },
  {
    id: 'dont-archive-unverified',
    name: 'Don\'t archive unverified',
    tag: 'openspec',
    description: 'Refuses the archive step while the change\'s tasks.md still has open boxes.',
    triggers: [{ on: 'openspec-before-step', steps: ['archive'] }],
    actions: ['deny'],
    runAs: 'inline',
    wait: 'yes',
    reason: `Check openspec/changes/${v('change')}/tasks.md first: archive only when every task is ticked and the change was verified.`,
  },
  {
    id: 'context-almost-full',
    name: 'Context almost full',
    tag: 'any session',
    description: 'At 80 % context, tells the agent to wrap up the current step and save key facts to memory.',
    triggers: [{ on: 'context-threshold', percent: 80 }],
    actions: ['inject-context'],
    runAs: 'inline',
    context: `The context is ${v('context.percent')} % full. Finish the current step, then save the key facts you still need with memory_save before it is compacted.`,
  },
  {
    id: 'budget-warning',
    name: 'Budget warning',
    tag: 'any session',
    description: 'When a session passes $2, notifies you.',
    triggers: [{ on: 'budget', usd: 2 }],
    actions: ['notify'],
    runAs: 'inline',
    notify: `${v('session.title')} has cost $${v('session.costUsd')} so far.`,
  },
];

const definitionOf = (item: Shipped): HookDefinition => {
  const { id: _id, tag: _tag, ...rest } = item;
  return {
    enabled: false,
    scope: { mode: 'all' },
    prompt: '',
    ...HOOK_DEFAULTS,
    ...rest,
  };
};

/**
 * Whether a shipped hook the user never switched is on: yes, unless `HOWLNESS_SHIPPED_HOOKS=off` (test engines set it,
 * so a shipped hook never joins a test that did not ask for it).
 */
export const shippedHooksOnByDefault = (): boolean => process.env.HOWLNESS_SHIPPED_HOOKS?.trim().toLowerCase() !== 'off';

/** The shipped hooks as Configure lists them, with whether each is on (`enabled` by id; the default when unset). */
export function builtinHooks(enabled: Record<string, boolean> = {}): HookInfo[] {
  const fallback = shippedHooksOnByDefault();
  return SHIPPED.map((item) => {
    const hook = definitionOf(item);
    return { ...hook, enabled: enabled[item.id] ?? fallback, id: item.id, path: '', errors: validateHook(hook), origin: 'builtin' as const, tag: item.tag };
  });
}

export const builtinHookIds = (): string[] => SHIPPED.map((item) => item.id);

/** A shipped hook's definition, for "copy to my hooks". */
export function builtinDefinition(id: string): HookDefinition | null {
  const item = SHIPPED.find((entry) => entry.id === id);
  return item ? definitionOf(item) : null;
}
