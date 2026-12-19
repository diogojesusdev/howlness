/**
 * The real lookups behind `RefSources`: the session folder, git, and the folder's OpenSpec files. What lives in the
 * engine's own stores (sessions, workspaces, artifacts, attachment numbers) is passed in by the caller.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseTaskItems } from './features/openspec/parse.js';
import { searchFiles } from './files.js';
import { commitInfo, detectDefaultBranchCached, headBranchSync, listBranches, recentCommits, repoStatus } from './git.js';
import type { RefSources } from './references.js';

type Own = Pick<RefSources, 'attachments' | 'sessions' | 'session' | 'workspaces' | 'artifacts' | 'agents' | 'skills' | 'models' | 'hooks' | 'secrets'>;

function dirs(folder: string): string[] {
  try {
    return fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name).sort();
  } catch {
    return [];
  }
}

/** The step number a tasks.md line starts with (`10.3`), or its line number when it has none. */
const stepId = (item: { text: string; line: number }): string => /^(?:\*\*|__)?(\d+(?:\.\d+)*)\.?(?=\s|\*|_|:|\)|$)/.exec(item.text)?.[1] ?? `L${item.line}`;

/**
 * Short-lived answers for the menu's git lookups: `listBranches` and `recentCommits` each start a git process, and
the menu asks on every keystroke. The promise is cached, so calls in the same tick share one process. A branch the
user just switched to (or commits just landed) show up after REF_CACHE_TTL_MS at most. `repoStatus` (the current
branch and the changed count) already has git.ts's own 2s cache.
 */
const REF_CACHE_TTL_MS = 4000;
const refCache = new Map<string, { at: number; value: Promise<unknown> }>();

function memoRef<T>(key: string, read: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const cached = refCache.get(key);
  if (cached && now - cached.at < REF_CACHE_TTL_MS) return cached.value as Promise<T>;
  const value = read();
  refCache.set(key, { at: now, value });
  value.catch(() => {
    if (refCache.get(key)?.value === value) refCache.delete(key);
  });
  if (refCache.size > 64) {
    const stale = [...refCache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, refCache.size - 64);
    for (const [old] of stale) refCache.delete(old);
  }
  return value;
}

export function folderRefSources(cwd: string, own: Own, openspecRoots: string[] = [cwd]): RefSources {
  const root = openspecRoots.find((candidate) => fs.existsSync(path.join(candidate, 'openspec'))) ?? null;
  return {
    cwd,
    ...own,
    searchFiles: (query) => {
      try {
        return searchFiles(cwd, query, 60).map((entry) => ({ path: entry.path, dir: entry.dir, size: entry.size }));
      } catch {
        return [];
      }
    },
    git: {
      branches: () => memoRef(`branches\u0000${cwd}`, () => listBranches(cwd)),
      // Read from .git/HEAD (no git process), the same value repoStatus reports, so a keystroke costs no status spawn.
      currentBranch: async () => headBranchSync(cwd) ?? null,
      defaultBranch: () => detectDefaultBranchCached(cwd).catch(() => null),
      commits: (limit) => memoRef(`commits\u0000${cwd}\u0000${limit}`, () => recentCommits(cwd, limit)),
      commit: (hash) => commitInfo(cwd, hash),
      changed: async () => (await repoStatus(cwd, { defaultBranch: null }).catch(() => null))?.changed ?? 0,
    },
    openspec: {
      changes: () => (root ? dirs(path.join(root, 'openspec', 'changes')).filter((name) => name !== 'archive') : []),
      specs: () => (root ? dirs(path.join(root, 'openspec', 'specs')) : []),
      steps: (change) => {
        if (!root || !dirs(path.join(root, 'openspec', 'changes')).includes(change)) return null;
        try {
          const markdown = fs.readFileSync(path.join(root, 'openspec', 'changes', change, 'tasks.md'), 'utf8');
          return parseTaskItems(markdown).items.map((item) => ({ id: stepId(item), text: item.text, done: item.done }));
        } catch {
          return [];
        }
      },
    },
  };
}
