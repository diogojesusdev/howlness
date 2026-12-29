import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { OpenSpecCliInfo, OpenSpecInfo, OpenSpecSchemaInfo } from '@howlness/protocol';
import { changeNames, listChanges } from './changes.js';
import type { ChangeHomes } from './homes.js';
import { usesJira } from './jira-use.js';
import { configSchemaName, storeIdOf } from './schema.js';

/**
 * Whether a scope folder is an OpenSpec root, cached per scope, plus one
 * recursive watcher per detected root that reports (debounced) changes under
 * `openspec/`. Only the scope root is checked (no monorepo sub-folders).
 */

export interface RootInfo {
  root: string;
  storeId: string | null;
  schema: string | null;
}

const isDir = (full: string) => {
  try {
    return fs.statSync(full).isDirectory();
  } catch {
    return false;
  }
};

/** `<dir>/openspec/` with a config.yaml, changes/ or specs/ makes `dir` an OpenSpec root. */
export function findRoot(dir: string): RootInfo | null {
  if (!dir) return null;
  const openspec = path.join(dir, 'openspec');
  if (!isDir(openspec)) return null;
  if (!['config.yaml', 'changes', 'specs'].some((name) => fs.existsSync(path.join(openspec, name)))) return null;
  const root = path.resolve(dir);
  return { root, storeId: storeIdOf(root), schema: configSchemaName(root) };
}

/** The change a path under `openspec/` belongs to (`changes/<id>/…` or `changes/archive/<id>/…`). */
export function changeOfPath(rel: string | null): string | null {
  if (!rel) return null;
  const parts = rel.split(/[\\/]/).filter(Boolean);
  if (parts[0] !== 'changes') return null;
  const id = parts[1] === 'archive' ? parts[2] : parts[1];
  return id && id !== 'archive' ? id : null;
}

/** A fingerprint of every file under a folder (names, sizes, mtimes), for the polling fallback. */
export function treeSignature(dir: string, limit = 5000): string {
  const hash = crypto.createHash('sha1');
  let left = limit;
  const walk = (current: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      hash.update(`!${current}`);
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (left-- <= 0) return;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        hash.update(`d:${full}\n`);
        if (depth < 8) walk(full, depth + 1);
      } else {
        const stat = fs.statSync(full, { throwIfNoEntry: false });
        hash.update(`f:${full}:${stat?.size ?? 0}:${stat?.mtimeMs ?? 0}\n`);
      }
    }
  };
  walk(dir, 0);
  return hash.digest('hex');
}

interface Watch {
  root: string;
  close: () => void;
  mode: 'watch' | 'poll';
}

interface CacheEntry {
  path: string;
  info: Omit<OpenSpecInfo, 'cli'> | null;
  at: number;
}

export interface DetectorOptions {
  /** Where the changes with their own checkout are (homes.ts); absent, every change is in the scope's folder. */
  homes?: ChangeHomes;
  /** Called once per burst of file events under a root's `openspec/`. */
  onChange: (scopeId: string, change: string | null) => void;
  cli?: () => OpenSpecCliInfo | null;
  /** How long "not an OpenSpec root" is believed before the folder is checked again. */
  missTtlMs?: number;
  debounceMs?: number;
  pollMs?: number;
  /** Tests force the polling fallback with `false`. */
  useWatch?: boolean;
}

export class OpenSpecDetector {
  #cache = new Map<string, CacheEntry>();
  #watches = new Map<string, Watch>();
  #options: Required<Omit<DetectorOptions, 'cli' | 'homes'>> & { cli: () => OpenSpecCliInfo | null };
  readonly #homes: ChangeHomes | null;

  constructor(options: DetectorOptions) {
    this.#homes = options.homes ?? null;
    this.#options = {
      cli: options.cli ?? (() => null),
      onChange: options.onChange,
      missTtlMs: options.missTtlMs ?? 10_000,
      debounceMs: options.debounceMs ?? 300,
      pollMs: options.pollMs ?? 10_000,
      useWatch: options.useWatch ?? true,
    };
  }

  /** The OpenSpec facts of a scope, or null when its folder is not an OpenSpec root. */
  info(scope: { id: string; path: string }): OpenSpecInfo | null {
    const now = Date.now();
    let entry = this.#cache.get(scope.id);
    const stale = !entry || entry.path !== scope.path || (!entry.info && now - entry.at > this.#options.missTtlMs);
    if (stale) {
      const found = findRoot(scope.path);
      const names = found ? this.#homes?.names(scope, found.root) ?? changeNames(found.root) : null;
      entry = { path: scope.path, at: now, info: found && names ? { ...found, activeChanges: names.active.length, usesJira: usesJira(found.root, [...names.active, ...names.archived]) } : null };
      this.#cache.set(scope.id, entry);
      if (entry.info) this.#watchAll(scope, entry.info.root);
      else this.#dropWatches(scope.id);
    }
    return entry!.info ? { ...entry!.info, cli: this.#options.cli() } : null;
  }

  /** The OpenSpec root that holds this change: its own checkout, else the scope's folder. Null when the scope is no root. */
  changeRoot(scope: { id: string; path: string }, change: unknown): string | null {
    const root = this.rootOf(scope);
    return root && this.#homes ? this.#homes.rootOf(scope, root, change) : root;
  }

  /** The folder a file of the scope is read from: a change's files are in its own checkout when it has one. */
  fileRoot(scope: { id: string; path: string }, file: string): string {
    const change = /^(?:\.\/)?openspec[\\/]+(changes[\\/].+)$/.exec(file)?.[1];
    return (change ? this.changeRoot(scope, changeOfPath(change)) : null) ?? scope.path;
  }

  /** The root of a scope known to be an OpenSpec root, without re-detecting. */
  rootOf(scope: { id: string; path: string }): string | null {
    return this.info(scope)?.root ?? null;
  }

  /** Every change of the scope, wherever its files are. */
  listChanges(scope: { id: string; path: string }, root: string, schema: OpenSpecSchemaInfo): ReturnType<typeof listChanges> {
    return this.#homes ? this.#homes.listChanges(scope, root, schema) : listChanges(root, schema);
  }

  invalidate(scopeId: string): void {
    this.#cache.delete(scopeId);
  }

  remove(scopeId: string): void {
    this.#cache.delete(scopeId);
    this.#dropWatches(scopeId);
  }

  /** One watch for the scope's folder and one for each open change's own checkout. */
  #watchAll(scope: { id: string; path: string }, root: string): void {
    const wanted = new Map([[scope.id, root]]);
    for (const home of this.#homes?.list(scope) ?? []) if (!home.archived) wanted.set(`${scope.id}\n${home.change}`, home.root);
    for (const key of [...this.#watches.keys()]) if (key.startsWith(`${scope.id}\n`) && !wanted.has(key)) this.#dropWatch(key);
    for (const [key, dir] of wanted) this.#ensureWatch(key, scope.id, dir);
  }

  #dropWatches(scopeId: string): void {
    for (const key of [...this.#watches.keys()]) if (key === scopeId || key.startsWith(`${scopeId}\n`)) this.#dropWatch(key);
  }

  watching(scopeId: string): 'watch' | 'poll' | null {
    return this.#watches.get(scopeId)?.mode ?? null;
  }

  dispose(): void {
    for (const id of [...this.#watches.keys()]) this.#dropWatch(id);
    this.#cache.clear();
  }

  #dropWatch(key: string): void {
    const watch = this.#watches.get(key);
    if (!watch) return;
    watch.close();
    this.#watches.delete(key);
  }

  #ensureWatch(key: string, scopeId: string, root: string): void {
    const existing = this.#watches.get(key);
    if (existing?.root === root) return;
    if (existing) this.#dropWatch(key);
    const dir = path.join(root, 'openspec');
    let timer: ReturnType<typeof setTimeout> | null = null;
    const pending = new Set<string>();
    let closed = false;
    const fire = (rel: string | null) => {
      if (closed) return;
      pending.add(changeOfPath(rel) ?? '');
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        const changes = [...pending];
        pending.clear();
        this.#cache.delete(scopeId);
        this.#options.onChange(scopeId, changes.length === 1 && changes[0] ? changes[0] : null);
      }, this.#options.debounceMs);
      timer.unref?.();
    };
    const watch: Watch = { root, mode: 'watch', close: () => undefined };
    const poll = () => {
      let last = treeSignature(dir);
      const interval = setInterval(() => {
        const next = treeSignature(dir);
        if (next !== last) {
          last = next;
          fire(null);
        }
      }, this.#options.pollMs);
      interval.unref?.();
      watch.mode = 'poll';
      watch.close = () => {
        closed = true;
        clearInterval(interval);
        if (timer) clearTimeout(timer);
      };
    };
    if (this.#options.useWatch) {
      try {
        // Listing a folder updates its metadata and Windows reports that too: an event on a
        // folder that was already there is not a change (files inside report their own path).
        // A new folder (a new change) or one that went away (archived) still counts.
        const knownDirs = folderSet(dir);
        const watcher = fs.watch(dir, { recursive: true }, (_event, filename) => {
          const rel = filename ? String(filename) : null;
          if (rel) {
            const key = rel.replace(/\\/g, '/');
            if (isDir(path.join(dir, rel))) {
              if (knownDirs.has(key)) return;
              knownDirs.add(key);
            } else {
              knownDirs.delete(key);
            }
          }
          fire(rel);
        });
        watcher.unref?.();
        watch.close = () => {
          closed = true;
          watcher.close();
          if (timer) clearTimeout(timer);
        };
        // A watch that dies (network drive, folder removed) falls back to polling.
        watcher.on('error', () => {
          watcher.close();
          if (!closed && this.#watches.get(key) === watch) {
            poll();
            fire(null);
          }
        });
      } catch {
        poll();
      }
    } else {
      poll();
    }
    this.#watches.set(key, watch);
  }
}

/** Every folder under `dir` (relative, forward slashes), bounded like treeSignature. */
function folderSet(dir: string, limit = 5000): Set<string> {
  const out = new Set<string>();
  const walk = (current: string, rel: string, depth: number) => {
    if (depth > 8 || out.size >= limit) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      out.add(childRel);
      walk(path.join(current, entry.name), childRel, depth + 1);
    }
  };
  walk(dir, '', 0);
  return out;
}
