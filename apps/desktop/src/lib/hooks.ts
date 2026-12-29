import {
  HOOK_DEFAULTS,
  HOOK_FREQUENCIES,
  HOOK_GROUPS,
  hookRunMode,
  hookTrigger,
  hookWaits,
  resolveRunAs,
  type HookDefinition,
  type HookGroup,
  type HookInfo,
  type HookOutcomeKind,
  type HookScope,
} from '@howlness/protocol';

/** Hooks grouped by when they run, in the order a session meets them; a hook sits under its first trigger's group. */
export function groupHooks(hooks: HookInfo[], query = ''): Array<{ id: HookGroup['id'] | 'problems'; label: string; description: string; hooks: HookInfo[] }> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = hooks.filter((hook) => {
    if (!words.length) return true;
    const text = `${hook.name} ${hook.description ?? ''} ${hook.triggers.map((spec) => `${spec.on} ${hookTrigger(spec.on)?.label ?? ''}`).join(' ')} ${hook.actions.join(' ')}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  // A file with problems is not run: it is listed first, on its own, so it does not pass for a working hook.
  const broken = shown.filter((hook) => hook.errors.length > 0);
  return [
    ...(broken.length ? [{ id: 'problems' as const, label: 'Needs fixing', description: 'Not run until the problems are fixed.', hooks: broken }] : []),
    ...HOOK_GROUPS
      .map((group) => ({ ...group, hooks: shown.filter((hook) => !hook.errors.length && groupOf(hook) === group.id) }))
      .filter((group) => group.hooks.length > 0),
  ];
}

/** What the OpenSpec section of a hook list says it holds. */
export const OPENSPEC_SECTION = { label: 'OpenSpec', description: 'Only run in workspaces that use OpenSpec. Other workspaces never list them.' } as const;

/** A hook list split in two: the hooks for every workspace, and the ones that only mean something in an OpenSpec workspace. */
export function splitOpenSpec<T extends { tag?: HookInfo['tag'] }>(items: readonly T[]): { general: T[]; openspec: T[] } {
  return { general: items.filter((item) => item.tag !== 'openspec'), openspec: items.filter((item) => item.tag === 'openspec') };
}

/** The group a hook is listed under; a hook whose triggers are all unknown is listed under Session. */
export function groupOf(hook: Pick<HookInfo, 'triggers'>): HookGroup['id'] {
  for (const spec of hook.triggers) {
    const trigger = hookTrigger(spec.on);
    if (trigger) return trigger.group;
  }
  return 'session';
}

/** One short line for a hook's scope. */
export function scopeLine(scope: HookScope): string {
  const names = [...(scope.repos ?? []), ...(scope.folders ?? []).map((folder) => folder.split(/[\\/]/).filter(Boolean).pop() ?? folder)];
  const list = names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
  if (scope.mode === 'include') return `Only ${list}${scope.noWorkspace ? ' + no workspace' : ''}`;
  if (scope.mode === 'exclude') return `All but ${list}`;
  return scope.noWorkspace === false ? 'All workspaces' : 'Everywhere';
}

/** The chip tone of how a run ended. */
export function outcomeTone(outcome: HookOutcomeKind): 'ok' | 'warn' | 'err' | 'info' | undefined {
  switch (outcome) {
    case 'denied': return 'err';
    case 'failed': return 'warn';
    case 'allowed': return 'ok';
    case 'redo':
    case 'rewritten':
    case 'changed':
    case 'asked': return 'info';
    default: return undefined;
  }
}

export function outcomeLabel(outcome: HookOutcomeKind): string {
  const labels: Record<HookOutcomeKind, string> = {
    allowed: 'allowed', denied: 'denied', asked: 'asked you', changed: 'changed it', redo: 'sent back', rewritten: 'rewrote it',
    noted: 'added a note', acted: 'acted', nothing: 'no change', skipped: 'skipped', failed: 'skipped',
  };
  return labels[outcome];
}

/** What a hook did, as the log's row says it after the hook's name ("Guard blocked it"). */
export function outcomeVerb(outcome: HookOutcomeKind, detail?: string): string {
  if (outcome === 'failed' && /^timed out/i.test(detail ?? '')) return 'timed out';
  const verbs: Record<HookOutcomeKind, string> = {
    allowed: 'allowed it', denied: 'blocked it', asked: 'asked you', changed: 'changed it', redo: 'sent it back', rewritten: 'rewrote it',
    noted: 'added a note', acted: 'acted', nothing: 'changed nothing', skipped: 'was skipped', failed: 'did not run',
  };
  return verbs[outcome];
}

/** The label of the mode a hook runs in (its own, or the one `auto` picks). */
export function modeLabel(hook: Pick<HookDefinition, 'runAs' | 'prompt' | 'tools'>): string {
  return hookRunMode(resolveRunAs(hook))?.label ?? '';
}

/** Whether the session waits for the hook on any of its triggers. */
export function waitsOn(hook: Pick<HookDefinition, 'runAs' | 'prompt' | 'tools' | 'wait' | 'actions' | 'triggers'>): boolean {
  return hook.triggers.some((spec) => hookWaits(hook, spec.on));
}

/** How often the hook fires, in words; empty for every time. */
export function frequencyLabel(hook: Pick<HookDefinition, 'frequency' | 'everyN'>): string {
  if (!hook.frequency || hook.frequency === 'always') return '';
  if (hook.frequency === 'every-n') return `every ${hook.everyN ?? 2}${ordinal(hook.everyN ?? 2)} time`;
  return (HOOK_FREQUENCIES.find((item) => item.id === hook.frequency)?.label ?? hook.frequency).toLowerCase();
}

const ordinal = (n: number): string => (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');

/** A new hook as the editor starts it: the first trigger, the defaults, nothing else. */
export function blankHook(): HookDefinition {
  return {
    name: '',
    enabled: false,
    triggers: [{ on: 'before-tool-call' }],
    actions: [],
    scope: { mode: 'all' },
    prompt: '',
    model: HOOK_DEFAULTS.model,
    effort: HOOK_DEFAULTS.effort,
    contextLimit: HOOK_DEFAULTS.contextLimit,
    agent: null,
    tools: HOOK_DEFAULTS.tools,
    timeoutSec: HOOK_DEFAULTS.timeoutSec,
    maxRedo: HOOK_DEFAULTS.maxRedo,
    priority: HOOK_DEFAULTS.priority,
  };
}

/** The definition part of a listed hook, for the editor (a plain copy: `$state` proxies cannot be cloned). */
export function definitionOf(hook: HookInfo): HookDefinition {
  const { id: _id, path: _path, errors: _errors, lastRun: _last, origin: _origin, overrides: _overrides, shadowed: _shadowed, tag: _tag, ...definition } = hook;
  return JSON.parse(JSON.stringify(definition)) as HookDefinition;
}

/**
 * The first message of a brainstorm session. Each box is optional: an empty one is a question the agent must work out
 * with the user, not a gap to fill with a guess.
 */
export function brainstormPrompt(input: { when: string; what: string; extra: string }): string {
  const part = (label: string, value: string) => (value.trim() ? `**${label}:** ${value.trim()}` : `**${label}:** not sure yet — help me decide.`);
  return [
    'I want to create an agentic hook in howlness. Use the agentic-hooks skill.',
    '',
    part('When it should run', input.when),
    part('What it should do', input.what),
    part('Anything else (limits, examples, where it applies)', input.extra),
    '',
    'Ask me what you need to know (one question at a time, with choices where you can), propose the trigger, filters, actions, '
      + 'scope and prompt, show me the hook file, and when I agree, write it to ~/.howlness/customize/agentic-hooks. '
      + 'Leave the hook off unless I explicitly ask to turn it on. '
      + 'Then link me to it in Settings → Agentic hooks.',
  ].join('\n');
}
