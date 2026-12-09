import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ChangePrComments,
  ChangePrCommentsEntry,
  ChangeRepos,
  ChangeReviews,
  ChangeReviewText,
  LocalEnvActionResult,
  LocalEnvStatus,
  Scope,
  SessionSummary,
} from '@howlness/protocol';
import { HttpError, jsonBody, type ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import type { PrCommentsService } from '../../source-control.js';
import { changeDetail } from './changes.js';
import type { OpenSpecDetector } from './detect.js';
import { RUNBOOK, type EnvCheckout, type LocalEnvs } from './localenv.js';
import type { TargetRepos } from './repos.js';
import { listReviews, readReview } from './reviews.js';
import { changeRef, type StageRunner } from './runner.js';
import { readSchema } from './schema.js';

const BASE = '/api/scopes/:id/openspec';
const MAX_RUNBOOK = 512 * 1024;
const LOG_TAIL = 16 * 1024;
/** The tag of a triage session started from the panel: listed with the change, not a stage the rules know. */
export const TRIAGE_STAGE = 'PR triage';

/**
 * The Phase 5.2/5.5 routes of a change: its local environment (env.json in
 * `{env folder}`: status, start/stop/link, the runbook and the service logs),
 * its code-review documents (`{review folder}`), and the review comments of
 * its pull requests with a read-only triage session (the Source control tab's
 * `prCommentsService`, reused).
 */
export function registerEnvRoutes(server: ApiServer, deps: {
  scopes: ScopeStore;
  detector: OpenSpecDetector;
  repos: TargetRepos;
  runner: StageRunner;
  envs: LocalEnvs;
  prComments?: PrCommentsService;
  notify: (scopeId: string, change: string | null) => void;
}): void {
  const rootOf = (id: string): { scope: Scope; root: string } => {
    const scope = deps.scopes.get(id);
    if (!scope) throw new HttpError(404, 'scope not found');
    const root = scope.openspec?.root ?? deps.detector.rootOf(scope);
    if (!root) throw new HttpError(404, 'This folder is not an OpenSpec root (no openspec/ folder).');
    return { scope, root };
  };

  const load = async (id: string, change: unknown, prs = false) => {
    const { scope, root } = rootOf(id);
    const files = await changeDetail(root, readSchema(root), change);
    const repos: ChangeRepos = await deps.repos.resolve(scope, root, changeRef(root, files), { prs });
    return { scope, root, files, repos };
  };

  /** The change's checkouts on its branch: where env.json may run commands and write link files. */
  const checkoutsOf = (repos: ChangeRepos): EnvCheckout[] => repos.repos
    .filter((target) => target.state === 'ready' && target.dir)
    .map((target) => ({ dir: target.dir!, repo: target.repo ?? target.name }));

  const status = async (id: string, change: unknown): Promise<LocalEnvStatus> => {
    const { scope, files, repos } = await load(id, change);
    const dir = deps.runner.envFolder(scope.id, files.name);
    return deps.envs.status(`${scope.id}/${files.name}`, files.name, dir, checkoutsOf(repos));
  };

  server
    .get(`${BASE}/changes/:change/env`, async ({ params }): Promise<LocalEnvStatus> => status(params.id!, params.change))
    .post(`${BASE}/changes/:change/env`, async ({ params, body }): Promise<LocalEnvActionResult> => {
      const { scope, files, repos } = await load(params.id!, params.change);
      if (files.archived) throw new HttpError(409, 'The change is archived.');
      const dir = deps.runner.envFolder(scope.id, files.name);
      const result = await deps.envs.act(`${scope.id}/${files.name}`, dir, checkoutsOf(repos), jsonBody(body));
      return { ok: true, restart: result.restart, status: await deps.envs.status(`${scope.id}/${files.name}`, files.name, dir, checkoutsOf(repos)) };
    })
    .get(`${BASE}/changes/:change/env/runbook`, async ({ params }): Promise<{ text: string; at: string; path: string }> => {
      const { scope, root } = rootOf(params.id!);
      const files = await changeDetail(root, readSchema(root), params.change);
      const file = path.join(deps.runner.envFolder(scope.id, files.name), RUNBOOK);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) throw new HttpError(404, 'There is no RUNBOOK.md yet: the Local env stage writes it.');
      if (stat.size > MAX_RUNBOOK) throw new HttpError(413, 'RUNBOOK.md is too large to show');
      return { text: await fs.readFile(file, 'utf8'), at: stat.mtime.toISOString(), path: file };
    })
    .get(`${BASE}/changes/:change/env/log`, async ({ params, url }): Promise<{ text: string; path: string }> => {
      const current = await status(params.id!, params.change);
      const name = url.searchParams.get('service') ?? '';
      const service = current.services.find((item) => item.name.toLowerCase() === name.toLowerCase());
      if (!service?.log) throw new HttpError(404, 'That service has no log yet.');
      const handle = await fs.open(service.log, 'r');
      try {
        const { size } = await handle.stat();
        const length = Math.min(size, LOG_TAIL);
        const buffer = Buffer.alloc(length);
        await handle.read(buffer, 0, length, size - length);
        return { text: buffer.toString('utf8'), path: service.log };
      } finally {
        await handle.close();
      }
    })
    .get(`${BASE}/changes/:change/reviews`, async ({ params }): Promise<ChangeReviews> => {
      const { scope, root } = rootOf(params.id!);
      const files = await changeDetail(root, readSchema(root), params.change);
      const readings = files.archived ? [] : await deps.runner.codeReadings(scope, root, files).catch(() => []);
      return listReviews(files.name, deps.runner.reviewFolder(scope.id, files.name), readings);
    })
    .get(`${BASE}/changes/:change/reviews/:name`, async ({ params }): Promise<ChangeReviewText> => {
      const { scope, root } = rootOf(params.id!);
      const files = await changeDetail(root, readSchema(root), params.change);
      return readReview(deps.runner.reviewFolder(scope.id, files.name), params.name);
    })
    .get(`${BASE}/changes/:change/pr-comments`, async ({ params }): Promise<ChangePrComments> => {
      const { root, files, repos } = await load(params.id!, params.change, true);
      const entries = prEntries(root, repos);
      await Promise.all(entries.map(async (entry) => {
        if (!entry.pr || entry.error) return;
        if (!deps.prComments) {
          entry.error = 'Reading pull request comments is not available here.';
          return;
        }
        try {
          entry.comments = await deps.prComments.comments({ path: entry.dir!, host: entry.host, repo: entry.repo });
          entry.open = entry.comments.items.filter((item) => !item.handledBy).length;
        } catch (error) {
          entry.error = error instanceof Error ? error.message : String(error);
        }
      }));
      return { change: files.name, prs: entries };
    })
    .post(`${BASE}/changes/:change/pr-comments/triage`, async ({ params, body }): Promise<{ session: SessionSummary }> => {
      const { scope, root, files, repos } = await load(params.id!, params.change, true);
      if (!deps.prComments) throw new HttpError(409, 'Triage is not available here.');
      const input = jsonBody<{ name?: string; ids?: string[] }>(body);
      const entry = prEntries(root, repos).find((item) => item.name === input.name);
      if (!entry?.pr) throw new HttpError(404, `${input.name ?? 'That repo'} has no pull request for this change.`);
      if (entry.error) throw new HttpError(409, entry.error);
      const session = await deps.prComments.triage(scope, { path: entry.dir!, host: entry.host, repo: entry.repo }, Array.isArray(input.ids) ? input.ids : null, {
        openspec: { change: files.name, stage: TRIAGE_STAGE },
        title: `Triage PR #${entry.pr.number} · ${files.name}`,
      });
      deps.notify(scope.id, files.name);
      return { session };
    });
}

/**
 * The pull requests of a change: each target repo's, and the store's own when
 * the store is not itself a target. Comments are read in the folder that is on
 * the change's branch, so a store folder on another branch is named, not read.
 */
export function prEntries(root: string, repos: ChangeRepos): ChangePrCommentsEntry[] {
  const entries: ChangePrCommentsEntry[] = repos.repos.map((target) => ({
    name: target.name,
    store: target.self,
    host: target.host,
    repo: target.repo,
    dir: target.dir,
    pr: target.pr,
    comments: null,
    open: 0,
    error: target.pr && (target.state !== 'ready' || !target.dir) ? 'No checkout on the change\'s branch yet: Prepare it in the Repos row.' : null,
  }));
  if (!repos.repos.some((target) => target.self) && repos.store.pr) {
    const onBranch = repos.store.current === repos.branch;
    entries.push({
      name: path.basename(root),
      store: true,
      host: repos.store.host,
      repo: repos.store.repo,
      dir: root,
      pr: repos.store.pr,
      comments: null,
      open: 0,
      error: onBranch ? null : `This folder is on ${repos.store.current ?? 'no branch'}, not ${repos.branch}: switch to it to read and triage the comments here.`,
    });
  }
  return entries.filter((entry) => entry.pr);
}
