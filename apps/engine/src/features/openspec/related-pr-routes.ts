import path from 'node:path';
import type { PullRequest, RelatedPr, RelatedPrCandidates, RelatedPrReason, RelatedPrs, Scope } from '@howlness/protocol';
import { HttpError, jsonBody, type ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import { findChange } from './changes.js';
import type { OpenSpecDetector } from './detect.js';
import { candidateContext, findCandidates, reasonsFor } from './related-candidates.js';
import { relatedPrKey, type RelatedPrTracker } from './related-prs.js';
import type { TargetRepos } from './repos.js';

const BASE = '/api/scopes/:id/openspec';
const CANDIDATES_TTL_MS = 60_000;

/** The Related PRs section of the sidebar: the tracked list of a change, add, remove, and the open PRs of a repo to pick from. */
export function registerRelatedPrRoutes(server: ApiServer, deps: {
  scopes: ScopeStore;
  detector: OpenSpecDetector;
  tracker: RelatedPrTracker;
  /** The change's repos and their own PRs, which the suggestions leave out and start from. */
  repos: Pick<TargetRepos, 'resolve'>;
  /** The open pull requests of a repo (`GitHubHosts.openPrs`). */
  openPrs: (host: string, repo: string) => Promise<PullRequest[]>;
  notify: (scopeId: string, change: string | null) => void;
}): void {
  /** The scope and the OpenSpec root; with a change, the root that holds that change (its own checkout, homes.ts). */
  const rootOf = (id: string, change?: unknown): { scope: Scope; root: string } => {
    const scope = deps.scopes.get(id);
    if (!scope) throw new HttpError(404, 'scope not found');
    const root = change === undefined ? scope.openspec?.root ?? deps.detector.rootOf(scope) : deps.detector.changeRoot(scope, change);
    if (!root) throw new HttpError(404, 'This folder is not an OpenSpec root (no openspec/ folder).');
    return { scope, root };
  };
  const changeOf = (id: string, change: string | undefined, write: boolean) => {
    const { scope, root } = rootOf(id, change);
    const entry = findChange(root, change ?? '');
    if (!entry) throw new HttpError(404, 'Change not found.');
    if (write && entry.archived) throw new HttpError(409, 'The change is archived.');
    return { scope, name: entry.name };
  };
  const contextOf = async (scope: Scope, root: string, name: string) => {
    const entry = findChange(root, name)!;
    const repos = await deps.repos.resolve(scope, root, { name: entry.name, dir: path.join(root, ...entry.rel.split('/')) }, { prs: true });
    return candidateContext({ name: entry.name, dir: path.join(root, ...entry.rel.split('/')), repos });
  };
  // Listing several repos is slow and the answer rarely changes in a minute: keep it, and `fresh` skips it.
  const cache = new Map<string, { at: number; value: RelatedPrCandidates }>();
  const candidatesOf = async (scope: Scope, name: string, tracked: RelatedPr[], fresh: boolean): Promise<RelatedPrCandidates> => {
    const key = `${scope.id}\n${name}`;
    const hit = cache.get(key);
    if (!fresh && hit && Date.now() - hit.at < CANDIDATES_TTL_MS) return hit.value;
    const { root } = rootOf(scope.id, name);
    const value = await findCandidates(name, await contextOf(scope, root, name), tracked, { openPrs: deps.openPrs });
    cache.set(key, { at: Date.now(), value });
    return value;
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
    .get(`${BASE}/changes/:change/related-prs/candidates`, async ({ params, url }): Promise<RelatedPrCandidates> => {
      const { scope, name } = changeOf(params.id!, params.change, false);
      const tracked = deps.tracker.list(scope.id, name);
      const found = await candidatesOf(scope, name, tracked, url.searchParams.get('fresh') === '1');
      const taken = new Set(tracked.map(relatedPrKey));
      return { ...found, candidates: found.candidates.filter((item) => !taken.has(relatedPrKey(item))) };
    })
    .get(`${BASE}/related-prs/open`, async ({ params, url }): Promise<{ prs: PullRequest[]; hints: Record<number, RelatedPrReason[]> }> => {
      const { scope, root } = rootOf(params.id!, url.searchParams.get('change') ?? undefined);
      const host = url.searchParams.get('host')?.trim() ?? '';
      const repo = url.searchParams.get('repo')?.trim() ?? '';
      if (!host || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new HttpError(400, 'Pass host and repo (owner/name).');
      let prs: PullRequest[];
      try {
        prs = await deps.openPrs(host, repo);
      } catch (error) {
        throw new HttpError(502, error instanceof Error ? error.message.split('\n')[0]! : String(error));
      }
      // With a change, the PRs that look related to it come back with the reason, so the list can show them first.
      const hints: Record<number, RelatedPrReason[]> = {};
      const entry = findChange(root, url.searchParams.get('change') ?? '');
      if (entry && !entry.archived) {
        try {
          const context = await contextOf(scope, root, entry.name);
          for (const pr of prs) {
            const reasons = reasonsFor({ number: pr.number, headRef: pr.headRef }, host, repo, context);
            if (reasons.length) hints[pr.number] = reasons;
          }
        } catch {
          // the plain list is still right without the hints
        }
      }
      return { prs, hints };
    });
}
