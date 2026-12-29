import os from 'node:os';
import path from 'node:path';
import type { RepoTarget, Scope } from '@howlness/protocol';
import { repoTop } from './homes.js';
import { mainCheckout, samePath } from './repos.js';

export { mainCheckout };

/**
 * A stage that edits a file in a repo the change does not list yet: that repo is one of the change's code repos, so it
 * is added as the agent's own pick (ADR-0076). Without it the change panel, the checks and Open PR miss the work.
 */

// Windows paths are one folder whatever their casing (a drive letter typed lower case, a folder renamed).
const caseless = (dir: string): string => (process.platform === 'win32' ? path.resolve(dir).toLowerCase() : path.resolve(dir));
const inside = (dir: string, file: string): boolean => {
  const relative = path.relative(caseless(dir), caseless(file));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};

/** The repo an edited file belongs to, or null when it is no repo of the change: the specs repo itself, a scratch folder, no git. */
export function repoOfEdit(file: string, options: { cwd: string; store: string; scopes: Scope[]; dataDir: string }): RepoTarget | null {
  const full = path.resolve(options.cwd, file);
  const found = repoTop(path.dirname(full));
  if (!found) return null;
  const main = mainCheckout(found.top);
  const store = repoTop(options.store);
  if (store && samePath(mainCheckout(store.top), main)) return null;
  const known = options.scopes.find((scope) => samePath(scope.path, main));
  if (known) return known.kind === 'repo' && known.host && known.repo ? { kind: 'repo', host: known.host, repo: known.repo } : { kind: 'folder', path: known.path };
  // The app's own data and the machine's temp folder hold throwaway checkouts, not the user's repos.
  if (inside(options.dataDir, main) || inside(os.tmpdir(), main)) return null;
  return { kind: 'folder', path: main };
}
