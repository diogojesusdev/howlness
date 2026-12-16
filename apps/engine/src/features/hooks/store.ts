import fs from 'node:fs';
import path from 'node:path';
import { hookIdOf, type HookDefinition, type HookInfo, type HookRunRecord, type HookRunSummary } from '@howlness/protocol';
import { customizeDir } from '../../home.js';
import { paths } from '../../paths.js';
import { readJson, writeJson } from '../../store.js';
import { overrideReverted, overrideSaved, overrideState, takeDiscarded } from '../../resource-edits.js';
import { parseHook, serializeHook } from './format.js';
import { builtinDefinition, builtinHooks } from './builtin.js';

export const HOOK_SUFFIX = '.hook.md';
/** Hooks are read at every trigger: the folder is re-read at most this often. */
const CACHE_MS = 1000;

export const hooksDir = (): string => path.join(customizeDir(), 'agentic-hooks');

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

/** Which shipped hooks the user switched on or off (an id not listed has the default: on). */
const builtinStateFile = (): string => path.join(paths.root(), 'builtin-hooks.json');

/**
 * The user's hook files in `~/.howlness/customize/agentic-hooks`, one `<id>.hook.md` each, plus the hooks howlness
 * ships (`origin: 'builtin'`). A user hook with a shipped hook's id replaces it: the shipped one is listed as
 * `shadowed` and never runs.
 */
export class HookStore {
  #cache: { at: number; dir: string; hooks: HookInfo[] } | null = null;
  #onChange: () => void;

  constructor(options: { onChange?: () => void } = {}) {
    this.#onChange = options.onChange ?? (() => undefined);
  }

  invalidate(): void {
    this.#cache = null;
  }

  list(): HookInfo[] {
    const dir = hooksDir();
    const now = Date.now();
    if (this.#cache && this.#cache.dir === dir && now - this.#cache.at < CACHE_MS) return this.#cache.hooks;
    let names: string[] = [];
    try {
      names = fs.readdirSync(dir).filter((name) => name.endsWith(HOOK_SUFFIX)).sort();
    } catch {
      names = [];
    }
    const hooks: HookInfo[] = [];
    for (const name of names) {
      const file = path.join(dir, name);
      let raw = '';
      try {
        raw = fs.readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      const { hook, errors } = parseHook(raw);
      hooks.push({ ...hook, id: name.slice(0, -HOOK_SUFFIX.length), path: file, errors, origin: 'user' });
    }
    const userIds = new Set(hooks.map((hook) => hook.id));
    const shipped = builtinHooks(this.#builtinState());
    for (const hook of hooks) {
      if (!shipped.some((item) => item.id === hook.id)) continue;
      hook.overrides = true;
      hook.tag = shipped.find((item) => item.id === hook.id)?.tag;
      hook.edit = overrideState(builtinHookKey(hook.id), true);
    }
    for (const hook of shipped) {
      if (userIds.has(hook.id)) {
        hooks.push({ ...hook, shadowed: true });
        continue;
      }
      const edit = overrideState(builtinHookKey(hook.id), false);
      hooks.push(edit ? { ...hook, edit } : hook);
    }
    this.#cache = { at: now, dir, hooks };
    return hooks;
  }

  /** The hooks that can run: everything listed except shipped hooks a user copy replaces. */
  active(): HookInfo[] {
    return this.list().filter((hook) => !hook.shadowed);
  }

  /** A hook by id: the user's own first, unless `origin` says which. */
  get(id: string, origin?: 'user' | 'builtin'): HookInfo | null {
    const matches = this.list().filter((hook) => hook.id === id && (!origin || (hook.origin ?? 'user') === origin));
    return matches.find((hook) => hook.origin !== 'builtin') ?? matches[0] ?? null;
  }

  /** The file's text, for "edit the file". A shipped hook has no file: its text is what a copy would hold. */
  raw(id: string): string {
    const hook = this.get(id);
    if (!hook) throw fail('hook not found', 404);
    if (hook.origin === 'builtin') return serializeHook(builtinDefinition(id)!);
    return fs.readFileSync(hook.path, 'utf8');
  }

  /** Copies a shipped hook into the user's hooks, with the same id, so it replaces the shipped one. */
  copyBuiltin(id: string): HookInfo {
    const shipped = this.get(id, 'builtin');
    const definition = builtinDefinition(id);
    if (!shipped || !definition) throw fail('shipped hook not found', 404);
    if (this.get(id, 'user')) throw fail('you already have a hook with this id', 409);
    return this.save(id, { ...definition, enabled: shipped.enabled });
  }

  /** Saves a hook. A new one (no id) gets an id from its name, made unique. Returns it as listed. */
  save(id: string | null, hook: HookDefinition): HookInfo {
    const dir = hooksDir();
    fs.mkdirSync(dir, { recursive: true });
    let target = id && safeId(id);
    if (id && !target) throw fail('invalid hook id');
    if (!target) {
      const base = hookIdOf(hook.name);
      target = base;
      // A new hook never takes a shipped hook's id by accident: that would replace the shipped one.
      const taken = (name: string) => fs.existsSync(path.join(dir, `${name}${HOOK_SUFFIX}`)) || !!builtinDefinition(name);
      for (let n = 2; taken(target); n += 1) target = `${base}-${n}`;
    }
    fs.writeFileSync(path.join(dir, `${target}${HOOK_SUFFIX}`), serializeHook(hook), 'utf8');
    if (builtinDefinition(target)) overrideSaved(builtinHookKey(target));
    this.#changed();
    return this.get(target, 'user')!;
  }

  /** Writes the file's text as given (the raw editor); the result may have errors, which the list shows. */
  saveRaw(id: string, text: string): HookInfo {
    const target = safeId(id);
    if (!target) throw fail('invalid hook id');
    fs.mkdirSync(hooksDir(), { recursive: true });
    fs.writeFileSync(path.join(hooksDir(), `${target}${HOOK_SUFFIX}`), text, 'utf8');
    if (builtinDefinition(target)) overrideSaved(builtinHookKey(target));
    this.#changed();
    return this.get(target, 'user')!;
  }

  /**
   * Back to the shipped version of a hook the user changed: their copy is removed (its on/off carries over) and its
   * text kept for `restoreBuiltin` until they save again.
   */
  revertBuiltin(id: string): HookInfo {
    const mine = this.get(id, 'user');
    if (!mine?.overrides) throw fail('that hook has no edit to revert', 404);
    overrideReverted(builtinHookKey(id), fs.readFileSync(mine.path, 'utf8'));
    fs.rmSync(mine.path, { force: true });
    writeJson(builtinStateFile(), { ...this.#builtinState(), [id]: mine.enabled });
    this.#changed();
    return this.get(id, 'builtin')!;
  }

  /** Write back the copy `revertBuiltin` kept. */
  restoreBuiltin(id: string): HookInfo {
    const text = builtinDefinition(id) ? takeDiscarded(builtinHookKey(id)) : undefined;
    if (text === undefined) throw fail('that hook has no edit to restore', 404);
    return this.saveRaw(id, text);
  }

  setEnabled(id: string, enabled: boolean, origin?: 'user' | 'builtin'): HookInfo {
    const hook = this.get(id, origin);
    if (!hook) throw fail('hook not found', 404);
    if (hook.origin === 'builtin') {
      writeJson(builtinStateFile(), { ...this.#builtinState(), [id]: enabled });
      this.#changed();
      return this.get(id, 'builtin')!;
    }
    const { id: _id, path: _path, errors: _errors, lastRun: _last, origin: _origin, overrides: _overrides, shadowed: _shadowed, tag: _tag, edit: _edit, ...definition } = hook;
    return this.save(id, { ...definition, enabled });
  }

  remove(id: string): void {
    const hook = this.get(id, 'user');
    if (!hook) throw fail('hook not found', 404);
    fs.rmSync(hook.path, { force: true });
    this.#changed();
  }

  #changed(): void {
    this.#cache = null;
    this.#onChange();
  }

  #builtinState(): Record<string, boolean> {
    const stored = readJson<Record<string, unknown>>(builtinStateFile(), {});
    return Object.fromEntries(Object.entries(stored ?? {}).filter(([, value]) => typeof value === 'boolean')) as Record<string, boolean>;
  }
}

const builtinHookKey = (id: string) => `builtin-hook:${id}`;

function safeId(id: string): string | null {
  const clean = String(id ?? '').trim();
  return /^[a-z0-9][a-z0-9-]{0,79}$/.test(clean) ? clean : null;
}

/** How many runs are kept for the inspect dialog. */
const MAX_RUNS = 400;

/** The last hook runs, for the chat's inspect dialog and each hook's "last run". */
export class HookRunStore {
  #runs: HookRunRecord[];
  #file: () => string;
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(file: () => string = () => path.join(paths.root(), 'hook-runs.json')) {
    this.#file = file;
    const stored = readJson<{ runs?: HookRunRecord[] }>(this.#file(), {});
    this.#runs = Array.isArray(stored.runs) ? stored.runs.filter((run) => run && typeof run.runId === 'string') : [];
  }

  add(run: HookRunRecord): void {
    this.#runs.push(run);
    if (this.#runs.length > MAX_RUNS) this.#runs.splice(0, this.#runs.length - MAX_RUNS);
    this.#schedule();
  }

  get(runId: string): HookRunRecord | null {
    return this.#runs.find((run) => run.runId === runId) ?? null;
  }

  lastOf(hookId: string): HookRunSummary | null {
    for (let index = this.#runs.length - 1; index >= 0; index -= 1) {
      const run = this.#runs[index]!;
      if (run.hookId === hookId) return summaryOf(run);
    }
    return null;
  }

  /** Hidden sessions of runs no longer kept, so the caller can delete them. */
  childSessions(): Set<string> {
    return new Set(this.#runs.map((run) => run.childSessionId).filter((id): id is string => !!id));
  }

  flush(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    try {
      writeJson(this.#file(), { runs: this.#runs });
    } catch {
      // the log is a convenience: a failed write only loses the inspect dialog's history
    }
  }

  #schedule(): void {
    if (this.#timer) return;
    this.#timer = setTimeout(() => this.flush(), 500);
    this.#timer.unref?.();
  }
}

const summaryDetail = (detail: string): string => {
  const line = detail.replace(/\s+/g, ' ').trim();
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
};

export const summaryOf = (run: HookRunRecord): HookRunSummary => ({
  runId: run.runId,
  hookId: run.hookId,
  name: run.name,
  trigger: run.trigger,
  outcome: run.outcome,
  ...(run.detail ? { detail: summaryDetail(run.detail) } : {}),
  durationMs: run.durationMs,
  at: run.at,
  ...(run.state ? { state: run.state } : {}),
  ...(run.startedAt ? { startedAt: run.startedAt } : {}),
  ...(run.runAs ? { runAs: run.runAs } : {}),
  ...(run.waited != null ? { waited: run.waited } : {}),
  ...(run.dry ? { dry: true } : {}),
  ...(run.childSessionId ? { childSessionId: run.childSessionId } : {}),
});
