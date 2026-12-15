import fs from 'node:fs';
import path from 'node:path';
import { hookIdOf, type HookDefinition, type HookInfo, type HookRunRecord, type HookRunSummary } from '@howlness/protocol';
import { customizeDir } from '../../home.js';
import { paths } from '../../paths.js';
import { readJson, writeJson } from '../../store.js';
import { parseHook, serializeHook } from './format.js';

export const HOOK_SUFFIX = '.hook.md';
/** Hooks are read at every trigger: the folder is re-read at most this often. */
const CACHE_MS = 1000;

export const hooksDir = (): string => path.join(customizeDir(), 'agentic-hooks');

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

/** The user's hook files in `~/.howlness/customize/agentic-hooks`, one `<id>.hook.md` each. */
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
      hooks.push({ ...hook, id: name.slice(0, -HOOK_SUFFIX.length), path: file, errors });
    }
    this.#cache = { at: now, dir, hooks };
    return hooks;
  }

  get(id: string): HookInfo | null {
    return this.list().find((hook) => hook.id === id) ?? null;
  }

  /** The file's text, for "edit the file". */
  raw(id: string): string {
    const hook = this.get(id);
    if (!hook) throw fail('hook not found', 404);
    return fs.readFileSync(hook.path, 'utf8');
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
      for (let n = 2; fs.existsSync(path.join(dir, `${target}${HOOK_SUFFIX}`)); n += 1) target = `${base}-${n}`;
    }
    fs.writeFileSync(path.join(dir, `${target}${HOOK_SUFFIX}`), serializeHook(hook), 'utf8');
    this.#changed();
    return this.get(target)!;
  }

  /** Writes the file's text as given (the raw editor); the result may have errors, which the list shows. */
  saveRaw(id: string, text: string): HookInfo {
    const target = safeId(id);
    if (!target) throw fail('invalid hook id');
    fs.mkdirSync(hooksDir(), { recursive: true });
    fs.writeFileSync(path.join(hooksDir(), `${target}${HOOK_SUFFIX}`), text, 'utf8');
    this.#changed();
    return this.get(target)!;
  }

  setEnabled(id: string, enabled: boolean): HookInfo {
    const hook = this.get(id);
    if (!hook) throw fail('hook not found', 404);
    const { id: _id, path: _path, errors: _errors, lastRun: _last, ...definition } = hook;
    return this.save(id, { ...definition, enabled });
  }

  remove(id: string): void {
    const hook = this.get(id);
    if (!hook) throw fail('hook not found', 404);
    fs.rmSync(hook.path, { force: true });
    this.#changed();
  }

  #changed(): void {
    this.#cache = null;
    this.#onChange();
  }
}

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

export const summaryOf = (run: HookRunRecord): HookRunSummary => ({
  runId: run.runId,
  hookId: run.hookId,
  name: run.name,
  trigger: run.trigger,
  outcome: run.outcome,
  ...(run.detail ? { detail: run.detail } : {}),
  durationMs: run.durationMs,
  at: run.at,
});
