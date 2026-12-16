import type { PullRequest, RelatedPrs, Scope } from '@howlness/protocol';
import { HttpError, jsonBody, type ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import { findChange } from './changes.js';
import type { OpenSpecDetector } from './detect.js';
import type { RelatedPrTracker } from './related-prs.js';

const BASE = '/api/scopes/:id/openspec';

/** The Related PRs section of the sidebar: the tracked list of a change, add, remove, and the open PRs of a repo to pick from. */
export function registerRelatedPrRoutes(server: ApiServer, deps: {
  scopes: ScopeStore;
  detector: OpenSpecDetector;
  tracker: RelatedPrTracker;
  /** The open pull requests of a repo (`GitHubHosts.openPrs`). */
  openPrs: (host: string, repo: string) => Promise<PullRequest[]>;
  notify: (scopeId: string, change: string | null) => void;
}): void {
  const rootOf = (id: string): { scope: Scope; root: string } => {
    const scope = deps.scopes.get(id);
    if (!scope) throw new HttpError(404, 'scope not found');
    const root = scope.openspec?.root ?? deps.detector.rootOf(scope);
    if (!root) throw new HttpError(404, 'This folder is not an OpenSpec root (no openspec/ folder).');
    return { scope, root };
  };
  const changeOf = (id: string, change: string | undefined, write: boolean) => {
    const { scope, root } = rootOf(id);
    const entry = findChange(root, change ?? '');
    if (!entry) throw new HttpError(404, 'Change not found.');
    if (write && entry.archived) throw new HttpError(409, 'The change is archived.');
    return { scope, name: entry.name };
  };
  const failed = (error: unknown): never => {
    const status = (error as { status?: number }).status;
    throw new HttpError(status ?? 500, error instanceof Error ? error.message : String(error));
  };

  server
    .get(`${BASE}/changes/:change/related-prs`, async ({ params, url }): Promise<RelatedPrs> => {
      const { scope, name } = changeOf(params.id!, params.change, false);
      return deps.tracker.read(scope.id, name, { fresh: url.searchParams.get('fresh') === '1' });
    })
    .post(`${BASE}/changes/:change/related-prs`, async ({ params, body }): Promise<RelatedPrs> => {
      const { scope, name } = changeOf(params.id!, params.change, true);
      try {
        await deps.tracker.add(scope.id, name, jsonBody<unknown>(body), 'user');
      } catch (error) {
        failed(error);
      }
      deps.notify(scope.id, name);
      return deps.tracker.read(scope.id, name);
    })
    .post(`${BASE}/changes/:change/related-prs/remove`, async ({ params, body }): Promise<RelatedPrs> => {
      const { scope, name } = changeOf(params.id!, params.change, true);
      try {
        deps.tracker.remove(scope.id, name, jsonBody<unknown>(body), 'user');
      } catch (error) {
        failed(error);
      }
      deps.notify(scope.id, name);
      return deps.tracker.read(scope.id, name);
    })
    .get(`${BASE}/related-prs/open`, async ({ params, url }): Promise<{ prs: PullRequest[] }> => {
      rootOf(params.id!);
      const host = url.searchParams.get('host')?.trim() ?? '';
      const repo = url.searchParams.get('repo')?.trim() ?? '';
      if (!host || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new HttpError(400, 'Pass host and repo (owner/name).');
      try {
        return { prs: await deps.openPrs(host, repo) };
      } catch (error) {
        throw new HttpError(502, error instanceof Error ? error.message.split('\n')[0]! : String(error));
      }
    });
}
