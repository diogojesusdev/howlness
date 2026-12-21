import type { Scope, ScopeGitRepo } from '@howlness/protocol';

/** Where a workspace's repository lives on the web, and how its header button names it. */
export interface RepoWebLink {
  host: string;
  repo: string;
  url: string;
  /** Tooltip and accessible name of the header icon button. */
  label: string;
}

type ScopeRepoSource = Pick<Scope, 'kind' | 'host' | 'repo'>;
type CheckoutRepoSource = Pick<ScopeGitRepo, 'host' | 'repo' | 'error'>;

const HOST = /^[\w.-]+(:\d+)?$/;
const REPO = /^[\w.-]+\/[\w.-]+$/;

/**
 * The repository page a workspace can open, or null when it has none to offer.
 *
 * A repo scope's repository is the one it was added for (`scope.host`/`scope.repo`), falling back to its
 * checkout's own remote. A folder scope has no repository of its own: its `origin` is what the git read
 * resolves (`first.host`/`first.repo`, through the engine's `parseRemoteUrl`). A folder with no `origin`,
 * a local-path remote or a failed git read offers nothing.
 */
export function scopeRepoWeb(
  scope: ScopeRepoSource | null | undefined,
  first: CheckoutRepoSource | null | undefined = null,
): RepoWebLink | null {
  const sources: Array<[string | null | undefined, string | null | undefined]> = [];
  if (scope?.kind === 'repo') sources.push([scope.host, scope.repo]);
  if (!first?.error) sources.push([first?.host, first?.repo]);
  for (const [rawHost, rawRepo] of sources) {
    const host = String(rawHost ?? '').trim().toLowerCase();
    const repo = String(rawRepo ?? '').trim().replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
    if (!HOST.test(host) || !REPO.test(repo)) continue;
    return { host, repo, url: `https://${host}/${repo}`, label: `Open ${host}/${repo} on the web` };
  }
  return null;
}
