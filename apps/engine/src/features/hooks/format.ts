import {
  HOOK_DEFAULTS,
  canonicalSessionValue,
  HOOK_SESSION_KINDS,
  isHookAction,
  isHookTrigger,
  validateHook,
  type BackendId,
  type HookActionId,
  type HookDefinition,
  type HookFrequency,
  type HookRunAs,
  type HookScope,
  type HookSchedule,
  type HookSessionKind,
  type HookTools,
  type HookTriggerSpec,
  type HookWait,
  type HookWhen,
} from '@howlness/protocol';
import { readFrontmatter, writeFrontmatter } from '../../frontmatter.js';

const THINKING = new Set(['off', 'minimal', 'low', 'medium', 'standard', 'high', 'xhigh', 'max']);
const TOOLS = new Set<HookTools>(['none', 'read-only', 'session']);

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : typeof value === 'number' ? String(value) : undefined);
const num = (value: unknown): number | undefined => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
};
const list = (value: unknown): string[] | undefined => {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
  const out = items.map((item) => String(item).trim()).filter(Boolean);
  return out.length ? out : undefined;
};

function schedule(value: unknown): HookSchedule | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const out: HookSchedule = {};
  const every = num(raw.everyMinutes ?? raw.every);
  if (every != null) out.everyMinutes = every;
  const at = text(raw.at);
  if (at) out.at = at;
  const day = num(raw.day);
  if (day != null) out.day = day;
  return Object.keys(out).length ? out : undefined;
}

function trigger(value: unknown): HookTriggerSpec | null {
  if (typeof value === 'string') return { on: value as HookTriggerSpec['on'] };
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const on = text(raw.on ?? raw.trigger);
  if (!on) return null;
  const spec: HookTriggerSpec = { on: on as HookTriggerSpec['on'] };
  const tools = list(raw.tools);
  if (tools) spec.tools = tools;
  const command = text(raw.command);
  if (command) spec.command = command;
  const paths = list(raw.paths);
  if (paths) spec.paths = paths;
  const textMatches = text(raw.textMatches);
  if (textMatches) spec.textMatches = textMatches;
  for (const key of ['idleMinutes', 'minTurnMinutes', 'percent', 'usd', 'credits', 'minutes'] as const) {
    const parsed = num(raw[key]);
    if (parsed != null) spec[key] = parsed;
  }
  const steps = list(raw.steps);
  if (steps) spec.steps = steps;
  const plan = schedule(raw.schedule);
  if (plan) spec.schedule = plan;
  return spec;
}

function when(value: unknown): HookWhen | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const out: HookWhen = {};
  // A saved hook that named the Workspace Master by its old kind ('orchestrator') matches the session as it is now.
  const kinds = list(raw.sessionKinds)?.map(canonicalSessionValue).filter((kind): kind is HookSessionKind => (HOOK_SESSION_KINDS as readonly string[]).includes(kind));
  if (kinds?.length) out.sessionKinds = kinds;
  const agents = list(raw.agents);
  if (agents) out.agents = agents;
  const backends = list(raw.backends)?.filter((backend): backend is BackendId => backend === 'openrouter' || backend === 'deepseek' || backend === 'copilot');
  if (backends?.length) out.backends = backends;
  const textMatches = text(raw.textMatches);
  if (textMatches) out.textMatches = textMatches;
  return Object.keys(out).length ? out : undefined;
}

function scope(value: unknown): HookScope {
  if (!value || typeof value !== 'object') return { mode: 'all' };
  const raw = value as Record<string, unknown>;
  const mode = raw.mode === 'include' || raw.mode === 'exclude' ? raw.mode : 'all';
  const out: HookScope = { mode };
  const repos = list(raw.repos);
  if (repos) out.repos = repos;
  const folders = list(raw.folders);
  if (folders) out.folders = folders;
  if (typeof raw.noWorkspace === 'boolean') out.noWorkspace = raw.noWorkspace;
  return out;
}

/** A hook from its file: YAML frontmatter for the settings, the body for the prompt. Unknown values are reported and dropped. */
export function parseHook(raw: string): { hook: HookDefinition; errors: string[] } {
  const front = readFrontmatter(raw);
  const data = front.data;
  const triggersRaw = Array.isArray(data.triggers) ? data.triggers : data.on != null ? [data.on] : [];
  const triggers = triggersRaw.map(trigger).filter((spec): spec is HookTriggerSpec => spec !== null);
  const actions = (list(data.actions) ?? []) as HookActionId[];
  const effort = text(data.effort);
  const tools = text(data.tools) as HookTools | undefined;
  const conditions = when(data.when);
  const hook: HookDefinition = {
    name: text(data.name) ?? '',
    ...(text(data.description) ? { description: text(data.description) } : {}),
    enabled: data.enabled === true || data.enabled === 'true',
    triggers,
    ...(conditions ? { when: conditions } : {}),
    actions,
    scope: scope(data.scope),
    prompt: front.body,
    ...(text(data.reason) ? { reason: text(data.reason) } : {}),
    ...(text(data.context) ? { context: text(data.context) } : {}),
    ...(text(data.notify) ? { notify: text(data.notify) } : {}),
    ...(text(data.message) ? { message: text(data.message) } : {}),
    ...(text(data.memory) ? { memory: text(data.memory) } : {}),
    ...(list(data.todos) ? { todos: list(data.todos) } : {}),
    ...(text(data.command) ? { command: text(data.command) } : {}),
    ...(text(data.switchTo) ? { switchTo: text(data.switchTo) } : {}),
    model: text(data.model) ?? HOOK_DEFAULTS.model,
    effort: effort && THINKING.has(effort) ? effort : HOOK_DEFAULTS.effort,
    contextLimit: num(data.contextLimit) ?? HOOK_DEFAULTS.contextLimit,
    agent: text(data.agent) ?? null,
    tools: tools && TOOLS.has(tools) ? tools : HOOK_DEFAULTS.tools,
    timeoutSec: num(data.timeoutSec) ?? HOOK_DEFAULTS.timeoutSec,
    maxRedo: Math.max(0, Math.min(10, Math.round(num(data.maxRedo) ?? HOOK_DEFAULTS.maxRedo))),
    priority: Math.round(num(data.priority) ?? HOOK_DEFAULTS.priority),
    ...(text(data.runAs) && text(data.runAs) !== 'auto' ? { runAs: text(data.runAs) as HookRunAs } : {}),
    ...(text(data.wait) && text(data.wait) !== 'auto' ? { wait: text(data.wait) as HookWait } : {}),
    ...(text(data.frequency) && text(data.frequency) !== 'always' ? { frequency: text(data.frequency) as HookFrequency } : {}),
    ...(num(data.everyN) != null ? { everyN: Math.round(num(data.everyN)!) } : {}),
  };
  const errors = [...(front.error ? [`The frontmatter is not valid YAML: ${front.error}`] : []), ...validateHook(hook)];
  if (data.enabled !== undefined && typeof data.enabled !== 'boolean' && data.enabled !== 'true' && data.enabled !== 'false') {
    errors.push('Set enabled to true or false, or leave it out to keep the hook off.');
  }
  // Keep only what the catalog knows, so a typo is reported but never run.
  hook.triggers = hook.triggers.filter((spec) => isHookTrigger(spec.on));
  hook.actions = hook.actions.filter(isHookAction);
  return { hook, errors };
}

/** The file text of a hook; defaults are left out so a hand-written file stays short. */
export function serializeHook(hook: HookDefinition): string {
  const data: Record<string, unknown> = {
    name: hook.name,
    description: hook.description,
    enabled: hook.enabled,
    triggers: hook.triggers.map((spec) => (Object.keys(spec).some((key) => key !== 'on') ? spec : spec.on)),
    when: hook.when && Object.keys(hook.when).length ? hook.when : undefined,
    actions: hook.actions,
    scope: hook.scope.mode === 'all' && hook.scope.noWorkspace !== false ? undefined : hook.scope,
    reason: hook.reason,
    context: hook.context,
    notify: hook.notify,
    message: hook.message,
    memory: hook.memory,
    todos: hook.todos,
    command: hook.command,
    switchTo: hook.switchTo,
    model: hook.model === HOOK_DEFAULTS.model ? undefined : hook.model,
    effort: hook.effort === HOOK_DEFAULTS.effort ? undefined : hook.effort,
    contextLimit: hook.contextLimit === HOOK_DEFAULTS.contextLimit ? undefined : hook.contextLimit,
    agent: hook.agent || undefined,
    tools: hook.tools === HOOK_DEFAULTS.tools ? undefined : hook.tools,
    timeoutSec: hook.timeoutSec === HOOK_DEFAULTS.timeoutSec ? undefined : hook.timeoutSec,
    maxRedo: hook.maxRedo === HOOK_DEFAULTS.maxRedo ? undefined : hook.maxRedo,
    priority: hook.priority === HOOK_DEFAULTS.priority ? undefined : hook.priority,
    runAs: hook.runAs && hook.runAs !== 'auto' ? hook.runAs : undefined,
    wait: hook.wait && hook.wait !== 'auto' ? hook.wait : undefined,
    frequency: hook.frequency && hook.frequency !== 'always' ? hook.frequency : undefined,
    everyN: hook.frequency === 'every-n' ? hook.everyN : undefined,
  };
  return writeFrontmatter(data, hook.prompt ?? '');
}
