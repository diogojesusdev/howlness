/**
 * The real lookups behind `RefSources`: the session folder, git, and the folder's OpenSpec files. What lives in the
 * engine's own stores (sessions, workspaces, artifacts, attachment numbers) is passed in by the caller.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseTaskItems } from './features/openspec/parse.js';
import { searchFiles } from './files.js';
import { commitInfo, detectDefaultBranchCached, listBranches, recentCommits, repoStatus } from './git.js';
import type { RefSources } from './references.js';

type Own = Pick<RefSources, 'attachments' | 'sessions' | 'session' | 'workspaces' | 'artifacts' | 'agents' | 'skills' | 'models' | 'hooks'>;

function dirs(folder: string): string[] {
  try {
    return fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).map((entry) => entry.name).sort();
  } catch {
    return [];
  }
}

/** The step number a tasks.md line starts with (`10.3`), or its line number when it has none. */
const stepId = (item: { text: string; line: number }): string => /^(?:\*\*|__)?(\d+(?:\.\d+)*)\.?(?=\s|\*|_|:|\)|$)/.exec(item.text)?.[1] ?? `L${item.line}`;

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
      branches: () => listBranches(cwd),
      currentBranch: async () => (await repoStatus(cwd, { defaultBranch: null }).catch(() => null))?.branch ?? null,
      defaultBranch: () => detectDefaultBranchCached(cwd).catch(() => null),
      commits: (limit) => recentCommits(cwd, limit),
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
