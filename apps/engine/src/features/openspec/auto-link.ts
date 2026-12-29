import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { RepoTarget, Scope } from '@howlness/protocol';
import { repoTop } from './homes.js';

/**
 * A stage that edits a file in a repo the change does not list yet: that repo is one of the change's code repos, so it
 * is added as the agent's own pick (ADR-0076). Without it the change panel, the checks and Open PR miss the work.
 */

const inside = (dir: string, file: string): boolean => {
  const relative = path.relative(path.resolve(dir), path.resolve(file));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

/** The main checkout a git folder belongs to: itself, or the repo a worktree was cut from. */
export function mainCheckout(top: string): string {
  try {
    const dotGit = path.join(top, '.git');
    if (!fs.statSync(dotGit).isFile()) return top;
    const pointer = /gitdir:\s*(.+)/.exec(fs.readFileSync(dotGit, 'utf8'))?.[1]?.trim();
    if (!pointer) return top;
    const own = path.resolve(top, pointer);
    const common = path.resolve(own, fs.readFileSync(path.join(own, 'commondir'), 'utf8').trim());
    return path.basename(common) === '.git' ? path.dirname(common) : top;
  } catch {
    return top;
  }
}

/** The repo an edited file belongs to, or null when it is no repo of the change: the specs repo itself, a scratch folder, no git. */
export function repoOfEdit(file: string, options: { cwd: string; store: string; scopes: Scope[]; dataDir: string }): RepoTarget | null {
  const full = path.resolve(options.cwd, file);
  const found = repoTop(path.dirname(full));
  if (!found) return null;
  const main = mainCheckout(found.top);
  const store = repoTop(options.store);
  if (store && path.resolve(mainCheckout(store.top)) === path.resolve(main)) return null;
  const known = options.scopes.find((scope) => path.resolve(scope.path) === path.resolve(main));
  if (known) return known.kind === 'repo' && known.host && known.repo ? { kind: 'repo', host: known.host, repo: known.repo } : { kind: 'folder', path: known.path };
  // The app's own data and the machine's temp folder hold throwaway checkouts, not the user's repos.
  if (inside(options.dataDir, main) || inside(os.tmpdir(), main)) return null;
  return { kind: 'folder', path: main };
}
