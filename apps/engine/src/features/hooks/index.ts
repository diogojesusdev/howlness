import { HOOK_FREQUENCIES, HOOK_RUN_MODES, HOOK_TRIGGERS, validateHook, type HookDefinition, type HookInfo, type HookRunSummary, type Scope } from '@howlness/protocol';
import { ApiServer, HttpError, jsonBody } from '../../server.js';
import { exec } from '../../exec.js';
import { git } from '../../exec.js';
import type { ScopeStore } from '../../scopes.js';
import type { SessionHost } from '../../sessions.js';
import type { EventHub } from '../../ws.js';
import type { ScopeMemory } from '../../memory.js';
import { listAgents } from '../../agents.js';
import { listMcpServers } from '../../mcp.js';
import { openTarget } from '../../open-target.js';
import { forThisComputer } from '../../platform-command.js';
import fs from 'node:fs';
import { HookEngine, hookOn, inScope, repoOfFolder, type HookEvent } from './engine.js';
import { provideHookCapabilities } from '../../capabilities.js';
import { HookRunStore, HookStore, hooksDir } from './store.js';

/** The tools a hook's tool filter can name, besides each MCP server's `mcp__<server>__*`. */
const KNOWN_TOOLS = [
  'bash', 'read', 'write', 'edit', 'grep', 'find', 'ls', 'delete', 'move', 'webfetch', 'web_fetch', 'web_search',
  'task', 'ask_user', 'ask_user_secret', 'todo_write', 'todo_tick', 'set_goal', 'publish_artifact', 'start_session', 'message_session',
  'memory_save', 'ui_open', 'ui_act', 'ui_assert', 'ui_screenshot',
];

const OPENSPEC_STEPS = ['explore', 'propose', 'apply', 'verify', 'review', 'archive', 'sync'];

/** A Try it run's tool arguments: the JSON the user typed, or none. */
const argsOf = (text: string | undefined): Record<string, unknown> => {
  try {
    const parsed: unknown = text ? JSON.parse(text) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
};

/** How often the scheduler looks for due schedule hooks. */
const TICK_MS = 30_000;

/**
 * Agentic hooks (docs/AGENTIC-HOOKS.md). main.ts calls this once; sessions reach the engine through
 * `SessionHost.setHooks`, Configure through the `/api/hooks` routes.
 */
export function registerHooks(server: ApiServer, deps: {
  hub: EventHub;
  sessions: SessionHost;
  scopes: ScopeStore;
  memory: ScopeMemory;
}): { engine: HookEngine; close: () => void } {
  const { hub, sessions, scopes, memory } = deps;
  const store = new HookStore({ onChange: () => hub.publish({ type: 'hooks.changed', sessionId: '' }) });
  const runs = new HookRunStore();
  const engine = new HookEngine({
    store,
    runs,
    host: sessions.hookHost({
      writeMemory: (scopeId, text) => {
        memory.store(scopeId).add({ text, priority: 'normal', by: 'agent' });
        hub.publish({ type: 'memory.changed', sessionId: '', scopeId });
      },
      runCommand: async (cwd, command, signal) => {
        const local = forThisComputer(command);
        if ('problem' in local) return { code: 1, output: local.problem };
        const result = process.platform === 'win32'
          ? await exec(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${command}"`], { cwd, signal, windowsVerbatimArguments: true, timeoutMs: 15 * 60_000 })
          : await exec('/bin/sh', ['-c', local.command], { cwd, signal, timeoutMs: 15 * 60_000 });
        return { code: result.code, output: `${result.stdout}${result.stderr ? `\n${result.stderr}` : ''}`.trim() };
      },
      diff: async (cwd) => {
        const tracked = await git(cwd, ['diff', 'HEAD', '--no-color'], 30_000).catch(() => '');
        const untracked = await git(cwd, ['ls-files', '--others', '--exclude-standard'], 30_000).catch(() => '');
        return `${tracked}${untracked ? `\n\nNew files (not in git yet):\n${untracked}` : ''}`.trim() || '(no uncommitted changes)';
      },
    }),
  });
  sessions.setHooks(engine);

  // Hidden runs the log forgot are deleted now and then, so they do not pile up.
  const prune = setInterval(() => sessions.pruneHookRuns(runs.childSessions()), 10 * 60_000);
  prune.unref?.();

  provideHookCapabilities(() => store.active().map((hook) => ({ id: hook.id, name: hook.name, origin: hook.origin ?? 'user', enabled: hook.enabled, ...(hook.overrides ? { howlness: true } : {}), ...(hook.tag ? { tag: hook.tag } : {}), ...(hook.description ? { description: hook.description } : {}) })));

  const scheduler = new HookScheduler(engine, scopes);
  scheduler.start();

  const withLastRun = (hook: HookInfo): HookInfo => ({ ...hook, lastRun: runs.lastOf(hook.id) });
  const definitionOf = (input: unknown): HookDefinition => {
    const raw = (input ?? {}) as Partial<HookDefinition>;
    if (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') throw new HttpError(400, 'Say whether to switch the hook on or off.');
    const hook: HookDefinition = {
      name: String(raw.name ?? '').trim(),
      ...(raw.description ? { description: String(raw.description) } : {}),
      enabled: raw.enabled === true,
      triggers: Array.isArray(raw.triggers) ? raw.triggers : [],
      ...(raw.when ? { when: raw.when } : {}),
      actions: Array.isArray(raw.actions) ? raw.actions : [],
      scope: raw.scope && typeof raw.scope === 'object' ? raw.scope : { mode: 'all' },
      prompt: String(raw.prompt ?? ''),
      ...(raw.reason ? { reason: String(raw.reason) } : {}),
      ...(raw.context ? { context: String(raw.context) } : {}),
      ...(raw.notify ? { notify: String(raw.notify) } : {}),
      ...(raw.message ? { message: String(raw.message) } : {}),
      ...(raw.memory ? { memory: String(raw.memory) } : {}),
      ...(Array.isArray(raw.todos) && raw.todos.length ? { todos: raw.todos.map(String) } : {}),
      ...(raw.command ? { command: String(raw.command) } : {}),
      ...(raw.switchTo ? { switchTo: String(raw.switchTo) } : {}),
      model: String(raw.model ?? 'auto') || 'auto',
      effort: String(raw.effort ?? 'low') || 'low',
      contextLimit: Number(raw.contextLimit) || 64_000,
      agent: raw.agent ? String(raw.agent) : null,
      tools: raw.tools === 'read-only' || raw.tools === 'session' ? raw.tools : 'none',
      timeoutSec: Number(raw.timeoutSec) || 60,
      maxRedo: Number.isFinite(Number(raw.maxRedo)) ? Number(raw.maxRedo) : 2,
      priority: Number(raw.priority) || 0,
      ...(raw.runAs && raw.runAs !== 'auto' && HOOK_RUN_MODES.some((mode) => mode.id === raw.runAs) ? { runAs: raw.runAs } : {}),
      ...(raw.wait === 'yes' || raw.wait === 'no' ? { wait: raw.wait } : {}),
      ...(raw.frequency && raw.frequency !== 'always' && HOOK_FREQUENCIES.some((item) => item.id === raw.frequency) ? { frequency: raw.frequency } : {}),
      ...(raw.frequency === 'every-n' ? { everyN: Math.max(2, Math.floor(Number(raw.everyN) || 2)) } : {}),
    };
    const errors = validateHook(hook);
    if (errors.length) throw new HttpError(400, errors.join(' '));
    return hook;
  };

  server
    .get('/api/hooks', () => ({ hooks: store.list().map(withLastRun), dir: hooksDir() }))
    .post('/api/hooks', ({ body }) => {
      const input = jsonBody<{ id?: string | null; hook?: unknown }>(body);
      return withLastRun(store.save(input.id ?? null, definitionOf(input.hook)));
    })
    .get('/api/hooks/suggestions', ({ url }) => {
      const cwd = url.searchParams.get('cwd') ?? '';
      const servers = (() => {
        try {
          return listMcpServers(cwd).map((server) => server.name);
        } catch {
          return [];
        }
      })();
      return {
        tools: [...KNOWN_TOOLS, ...servers.map((name) => `mcp__${name}__*`)],
        agents: listAgents(cwd).filter((agent) => !agent.hidden).map((agent) => ({ id: agent.id, name: agent.name })),
        steps: OPENSPEC_STEPS,
        triggers: HOOK_TRIGGERS.map((trigger) => trigger.id),
      };
    })
    .post('/api/hooks/open', async () => {
      fs.mkdirSync(hooksDir(), { recursive: true });
      try { await openTarget(hooksDir(), 'folder'); } catch (error) { throw new HttpError(500, error instanceof Error ? error.message : String(error)); }
      return { ok: true };
    })
    .get('/api/hooks/runs/:runId', ({ params }) => {
      const run = runs.get(params.runId);
      if (!run) throw new HttpError(404, 'that hook run is no longer kept');
      return run;
    })
    .get('/api/hooks/:id/raw', ({ params }) => ({ text: store.raw(params.id) }))
    .put('/api/hooks/:id/raw', ({ params, body }) => {
      const input = jsonBody<{ text?: string }>(body);
      if (typeof input.text !== 'string') throw new HttpError(400, 'the file text is required');
      return withLastRun(store.saveRaw(params.id, input.text));
    })
    .post('/api/hooks/dry-run', async ({ body }) => {
      const input = jsonBody<{ hook?: unknown; values?: Record<string, string> }>(body);
      const definition = definitionOf(input.hook);
      const hook: HookInfo = { ...definition, id: 'dry-run', path: '', errors: [] };
      const trigger = definition.triggers[0]?.on ?? 'manual';
      const scope = scopes.list().find((item) => item.internal) ?? scopes.list()[0] ?? null;
      const values = input.values ?? {};
      const event: HookEvent = {
        trigger,
        session: null,
        scope: scope ? { scopeId: scope.id, scopePath: scope.path, workspace: scope.label, internal: !!scope.internal, repo: repoOfFolder(scope.path) } : null,
        text: values.text ?? values.prompt ?? values.reply ?? values.command ?? '',
        ...(values.tool || values.command ? { tool: { name: values.tool ?? 'bash', args: argsOf(values.args), ...(values.command ? { command: values.command } : {}), paths: values.paths ? values.paths.split(/\s*,\s*/).filter(Boolean) : [], ...(values.result ? { result: values.result } : {}) } } : {}),
        ...(values.prompt ? { prompt: values.prompt } : {}),
        ...(values.reply ? { reply: values.reply } : {}),
        ...(values.error ? { error: values.error } : {}),
        ...(values.step ? { step: values.step } : {}),
        ...(values.change ? { change: values.change } : {}),
        ...(values.plan ? { plan: values.plan } : {}),
      };
      return { run: await engine.dryRun(hook, event) };
    })
    .post('/api/hooks/:id/copy', ({ params }) => withLastRun(store.copyBuiltin(params.id)))
    .post('/api/hooks/:id/revert', ({ params }) => withLastRun(store.revertBuiltin(params.id)))
    .post('/api/hooks/:id/restore', ({ params }) => withLastRun(store.restoreBuiltin(params.id)))
    .post('/api/hooks/:id/enabled', ({ params, body }) => {
      const input = jsonBody<{ enabled?: boolean; origin?: string }>(body);
      if (typeof input.enabled !== 'boolean') throw new HttpError(400, 'Say whether to switch the hook on or off.');
      const origin = input.origin === 'builtin' || input.origin === 'user' ? input.origin : undefined;
      return withLastRun(store.setEnabled(params.id, input.enabled, origin));
    })
    .post('/api/hooks/:id/run', async ({ params }) => {
      const hook = store.get(params.id);
      if (!hook) throw new HttpError(404, 'hook not found');
      if (hook.errors.length) throw new HttpError(409, hook.errors.join(' '));
      return { runs: await scheduler.runNow(hook) };
    })
    .delete('/api/hooks/:id', ({ params }) => {
      store.remove(params.id);
      return { ok: true };
    });

  return {
    engine,
    close: () => {
      scheduler.stop();
      clearInterval(prune);
      runs.flush();
    },
  };
}

/**
 * Runs `schedule` hooks when they are due: every N minutes, daily at a time, or weekly. A hook runs once per workspace
 * its scope names (include), else once with no workspace.
 */
export class HookScheduler {
  #engine: HookEngine;
  #scopes: Pick<ScopeStore, 'list'>;
  #timer: ReturnType<typeof setInterval> | null = null;
  /** hook id → when it last ran (ms). */
  #last = new Map<string, number>();

  constructor(engine: HookEngine, scopes: Pick<ScopeStore, 'list'>) {
    this.#engine = engine;
    this.#scopes = scopes;
  }

  start(): void {
    const started = Date.now();
    // Interval hooks count from the engine's start, not from the epoch.
    for (const hook of this.#engine.store.list()) this.#last.set(hook.id, started);
    this.#timer = setInterval(() => void this.tick(), TICK_MS);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** Whether a hook's schedule is due at `now`, given when it last ran. */
  static due(schedule: { everyMinutes?: number; at?: string; day?: number }, last: number, now: Date): boolean {
    if (schedule.everyMinutes && schedule.everyMinutes >= 5) return now.getTime() - last >= schedule.everyMinutes * 60_000;
    if (!schedule.at) return false;
    const [hours, minutes] = schedule.at.split(':').map(Number);
    if (schedule.day != null && now.getDay() !== schedule.day) return false;
    const slot = new Date(now);
    slot.setHours(hours!, minutes!, 0, 0);
    return now.getTime() >= slot.getTime() && last < slot.getTime();
  }

  async tick(now = new Date()): Promise<void> {
    for (const hook of this.#engine.store.active()) {
      if (hook.errors.length) continue;
      const spec = hook.triggers.find((item) => item.on === 'schedule');
      if (!spec?.schedule) continue;
      const last = this.#last.get(hook.id) ?? now.getTime();
      if (!this.#last.has(hook.id)) this.#last.set(hook.id, last);
      if (!HookScheduler.due(spec.schedule, last, now)) continue;
      const targets = this.#targets(hook).filter((target) => hookOn(hook, target.scopeId));
      if (targets.length === 0) continue;
      this.#last.set(hook.id, now.getTime());
      await this.#run(hook, targets).catch(() => undefined);
    }
  }

  /** Runs a hook now, as its schedule would: once per included workspace, else once with no workspace. */
  async runNow(hook: HookInfo): Promise<HookRunSummary[]> {
    this.#last.set(hook.id, Date.now());
    return this.#run(hook, this.#targets(hook));
  }

  async #run(hook: HookInfo, targets: Array<NonNullable<HookEvent['scope']>>): Promise<HookRunSummary[]> {
    const out: HookRunSummary[] = [];
    for (const target of targets) {
      const event: HookEvent = { trigger: 'schedule', session: null, scope: target, text: '' };
      const result = await this.#engine.fire(event, { only: hook.id, record: false });
      out.push(...result.runs);
    }
    return out;
  }

  #targets(hook: HookInfo): Array<NonNullable<HookEvent['scope']>> {
    const all = this.#scopes.list();
    const describe = (scope: Scope): NonNullable<HookEvent['scope']> => ({
      scopeId: scope.id,
      scopePath: scope.path,
      workspace: scope.label,
      internal: !!scope.internal,
      repo: scope.kind === 'repo' && scope.host && scope.repo ? `${scope.host}/${scope.repo}`.toLowerCase() : repoOfFolder(scope.path),
    });
    if (hook.scope.mode === 'include') {
      return all.filter((scope) => !scope.internal && !scope.background && inScope(hook, { session: null, scope: describe(scope) })).map(describe);
    }
    const internal = all.find((scope) => scope.internal);
    return [internal ? describe(internal) : { scopeId: '', scopePath: process.cwd(), workspace: 'No workspace', internal: true, repo: null }];
  }
}
