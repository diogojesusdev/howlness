import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ChangeGitColumn,
  ChangePrComments,
  ChangePrCommentsEntry,
  ChangeRepos,
  ChangeReviews,
  ChangeReviewText,
  FeatureLinkResult,
  FeatureLinkReview,
  LocalEnvActionInput,
  LocalEnvActionResult,
  LocalEnvSessionInput,
  LocalEnvStatus,
  PrCodeWindow,
  Scope,
  SessionSummary,
} from '@howlness/protocol';
import { HttpError, jsonBody, type ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import { fetchOriginThrottled, repoStatus } from '../../git.js';
import { withOpenComments, type PrCommentsService } from '../../source-control.js';
import { isOpenComment } from '../../prCommentRules.js';
import { changeDetail, etagOf } from './changes.js';
import { readCodeWindow } from './code-window.js';
import type { OpenSpecDetector } from './detect.js';
import { K8S_ENV_STAGE } from './feature-env.js';
import { LOCAL_ENV_STAGE } from './custom.js';
import { localEnvText, MANIFEST, parseManifest, readManifest, repoRunbookFile, RUNBOOK, type EnvCheckout, type LocalEnvs } from '../../env/localenv.js';
import { linkServicesStep, refreshClusterStep, type RemoteEnvStep } from './remote-env.js';
import type { ClusterLinkSource, ClusterLinks } from './cluster-links.js';
import { KubeRefusal } from './feature-kube.js';
import type { TargetRepos } from './repos.js';
import { readRuns, toCodeState } from './codeState.js';
import { listReviews, readReview } from './reviews.js';
import { changeRef, type StageRunner } from './runner.js';
import { readSchema } from './schema.js';

const BASE = '/api/scopes/:id/openspec';
const MAX_RUNBOOK = 512 * 1024;
const LOG_TAIL = 16 * 1024;
/** A probe that takes longer is given up when the environment is told to an agent. */
const SUMMARY_TIMEOUT_MS = 4000;
/** The tag of a triage session started from the panel: listed with the change, not a stage the rules know. */
export const TRIAGE_STAGE = 'PR triage';

/** The environment of a change as text for agents. */
export interface EnvSummaries {
  /** Probes it now (given up after a few seconds); empty until an environment has been set up. */
  summary: (scopeId: string, change: string) => Promise<string>;
  /** The last text any probe made, without probing; null when there is none. */
  snapshot: (scopeId: string, change: string) => string | null;
}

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
  clusterLinks: ClusterLinks;
  prComments?: PrCommentsService;
  notify: (scopeId: string, change: string | null) => void;
}): EnvSummaries {
  /** The scope and the OpenSpec root; with a change, the root that holds that change (its own checkout, homes.ts). */
  const rootOf = (id: string, change?: unknown): { scope: Scope; root: string } => {
    const scope = deps.scopes.get(id);
    if (!scope) throw new HttpError(404, 'scope not found');
    const root = change === undefined ? scope.openspec?.root ?? deps.detector.rootOf(scope) : deps.detector.changeRoot(scope, change);
    if (!root) throw new HttpError(404, 'This folder is not an OpenSpec root (no openspec/ folder).');
    return { scope, root };
  };

  const load = async (id: string, change: unknown, prs = false) => {
    const { scope, root } = rootOf(id, change);
    const files = await changeDetail(root, readSchema(root), change);
    const repos: ChangeRepos = await deps.repos.resolve(scope, root, changeRef(root, files), { prs });
    return { scope, root, files, repos };
  };

  /** The change's checkouts on its branch: where env.json may run commands and write link files. */
  const checkoutsOf = (repos: ChangeRepos): EnvCheckout[] => repos.repos
    .filter((target) => target.state === 'ready' && target.dir)
    .map((target) => ({ dir: target.dir!, repo: target.repo ?? target.name }));

  const snapshots = new Map<string, string>();
  const snapshotKey = (scopeId: string, change: string) => `${scopeId}/${change}`;

  /** The runbook file of one repo of a change: a repo name that leaves no safe file name is refused. */
  const repoRunbookOf = async (id: string, change: unknown, repo: unknown, env: unknown): Promise<string> => {
    if (env !== 'local' && env !== 'k8s') throw new HttpError(400, 'env must be local or k8s.');
    const { scope, root } = rootOf(id, change);
    const files = await changeDetail(root, readSchema(root), change);
    const file = repoRunbookFile(deps.runner.envFolder(scope.id, files.name), repo, env);
    if (!file) throw new HttpError(400, 'That is not a valid repo name.');
    return file;
  };

  const status = async (id: string, change: unknown): Promise<LocalEnvStatus> => {
    const { scope, files, repos } = await load(id, change);
    const dir = deps.runner.envFolder(scope.id, files.name);
    const description = await readManifest(dir);
    // The panel polls this every 20 s while the Workspace tab is open: a cluster link is read on each tick, so the row
    // says what the ConfigMap holds now rather than only after a Read press.
    const current = await deps.envs.status(`${scope.id}/${files.name}`, files.name, dir, checkoutsOf(repos), { clusterChecks: true, description });
    deps.clusterLinks.attach(scope.id, files.name, repos.branch, current.links, description.manifest?.links ?? [], files.archived);
    // Nothing is kept until an environment has been set up: sessions of a change without one hear nothing about it.
    if (current.manifest) snapshots.set(snapshotKey(scope.id, files.name), localEnvText(current));
    else snapshots.delete(snapshotKey(scope.id, files.name));
    return current;
  };

  /** The environment as text for an agent; a probe that takes long is given up, so a turn never waits for it. */
  const summary = async (id: string, change: string): Promise<string> => {
    const current = await Promise.race([
      status(id, change).catch(() => null),
      new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), SUMMARY_TIMEOUT_MS).unref?.();
      }),
    ]);
    return current?.manifest ? localEnvText(current) : '';
  };

  /**
   * One env session for one clear job: the click that starts it is the confirmation of the change its prompt names.
   * A K8s env job runs as the K8s env stage; a link between two local services runs as the Local env stage, which
   * owns the local env and its env.json links (the cluster stage is not needed for it).
   */
  const startSession = async (id: string, change: unknown, input: LocalEnvSessionInput): Promise<SessionSummary> => {
    const { scope, root, files, repos } = await load(id, change);
    if (files.archived) throw new HttpError(409, 'The change is archived.');
    const envFolder = deps.runner.envFolder(scope.id, files.name);
    const context = { change: files.name, branch: repos.branch, envFolder };
    // Link services uses Settings defaults, not the stage's saved model, effort or context. The subject names which job
    // of the stage this is, so the rail tells the runs apart and a new one replaces only its own kind.
    const start = (stage: string, step: RemoteEnvStep | null, userDefaults = false, subject?: string) => deps.runner.start(scope, root, readSchema(root), files.name, stage, step ? { prompt: step.prompt, followUp: false, ...(subject ? { subject } : {}), ...(userDefaults ? { userDefaults } : {}) } : {})
      .catch((error: unknown) => {
        if ((error as { status?: number }).status === 404) {
          throw new HttpError(409, `The ${stage} stage is off: turn it on in Settings → OpenSpec → Optional stages.`);
        }
        throw error;
      });
    const { manifest } = await readManifest(envFolder);
    if (!manifest) throw new HttpError(409, 'There is no environment description (env.json) yet: run the Local env or K8s env stage first.');
    const named = (name: unknown) => String(name ?? '').toLowerCase();
    if (input.kind === 'refresh') {
      const links = manifest.links.filter((link) => link.type === 'configmap' && (input.link === undefined || manifest.links.indexOf(link) === Number(input.link)));
      if (links.length === 0) throw new HttpError(409, 'There is no cluster setting to read.');
      return start(K8S_ENV_STAGE, refreshClusterStep(context, links), false, links.map((item) => `${item.from} → ${item.to}`).join(', '));
    }
    if (input.kind === 'link-services') {
      const current = await deps.envs.status(`${scope.id}/${files.name}`, files.name, envFolder, checkoutsOf(repos), { links: false });
      const from = current.services.find((service) => named(service.name) === named(input.from));
      const to = current.services.find((service) => named(service.name) === named(input.to));
      if (!from || !to || from.name === to.name) throw new HttpError(409, 'Pick two different services of this environment.');
      // A pair with a cluster service discovers a ConfigMap setting (the K8s env stage); two local services only edit
      // a git-ignored file and env.json, which the Local env stage owns.
      const stage = from.remote || to.remote ? K8S_ENV_STAGE : LOCAL_ENV_STAGE;
      return start(stage, linkServicesStep(context, from, to, manifest.links, typeof input.note === 'string' ? input.note.slice(0, 500) : ''), true, `${from.name} → ${to.name}`);
    }
    throw new HttpError(400, 'Unknown kind');
  };

  /** App-token routes only: neither the agent's MCP nor env.json can approve a target. */
  const clusterAction = async (id: string, change: unknown, body: unknown): Promise<string[] | FeatureLinkReview | FeatureLinkResult> => {
    const input = jsonBody<{ action?: unknown; link?: unknown; from?: unknown; to?: unknown; context?: unknown; confirmation?: unknown; approval?: unknown }>(body);
    const { scope, files, repos } = await load(id, change);
    if (files.archived) throw new HttpError(409, 'The change is archived.');
    const { link, from, to } = input;
    if (typeof link !== 'number' || !Number.isSafeInteger(link) || link < 0 || typeof from !== 'string' || typeof to !== 'string') {
      throw new HttpError(400, 'A link index and its two services are required.');
    }
    const dir = deps.runner.envFolder(scope.id, files.name);
    const source: ClusterLinkSource = {
      scopeId: scope.id, change: files.name, branch: repos.branch,
      read: async () => {
        const current = (await readManifest(dir)).manifest?.links[link];
        return current?.from === from && current.to === to ? current : null;
      },
    };
    try {
      const { action } = input;
      if (action === 'contexts') return await deps.clusterLinks.contexts(source);
      if (action === 'review' && typeof input.context === 'string') return await deps.clusterLinks.review(source, input.context);
      if (action === 'approve' && typeof input.confirmation === 'string') {
        const result = await deps.clusterLinks.approve(source, input.confirmation);
        deps.notify(scope.id, files.name);
        return result;
      }
      if ((action === 'link' || action === 'unlink' || action === 'read') && typeof input.approval === 'string') {
        const result = await deps.clusterLinks.act(source, input.approval, action);
        deps.notify(scope.id, files.name);
        return result;
      }
      throw new HttpError(400, 'That is not a valid cluster link action.');
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error instanceof KubeRefusal) throw new HttpError(409, error.message);
      throw new HttpError(502, 'The app could not check the cluster target or save its approval.');
    }
  };

  server
    .get(`${BASE}/changes/:change/env`, async ({ params }): Promise<LocalEnvStatus> => status(params.id!, params.change))
    .post(`${BASE}/changes/:change/env/cluster-link`, ({ params, body }) => clusterAction(params.id!, params.change, body))
    .post(`${BASE}/changes/:change/env/session`, async ({ params, body }): Promise<{ session: SessionSummary }> => {
      const session = await startSession(params.id!, params.change, jsonBody<LocalEnvSessionInput>(body));
      deps.notify(params.id!, session.openspec?.change ?? null);
      return { session };
    })
    .post(`${BASE}/changes/:change/env`, async ({ params, body }): Promise<LocalEnvActionResult> => {
      const { scope, files, repos } = await load(params.id!, params.change);
      if (files.archived) throw new HttpError(409, 'The change is archived.');
      const dir = deps.runner.envFolder(scope.id, files.name);
      const input = jsonBody<LocalEnvActionInput>(body);
      if (input.action === 'check') throw new HttpError(409, 'Use Read on a confirmed cluster link to read it again, or start the K8s env stage from the Apply menu to find the deployment again.');
      const result = await deps.envs.act(`${scope.id}/${files.name}`, dir, checkoutsOf(repos), input);
      return { ok: true, restart: result.restart, status: await status(scope.id, files.name) };
    })
    .get(`${BASE}/changes/:change/env/runbook`, async ({ params }): Promise<{ text: string; at: string; path: string; etag: string }> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      const file = path.join(deps.runner.envFolder(scope.id, files.name), RUNBOOK);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) throw new HttpError(404, 'There is no RUNBOOK.md yet: the Local env stage writes it.');
      if (stat.size > MAX_RUNBOOK) throw new HttpError(413, 'RUNBOOK.md is too large to show');
      const text = await fs.readFile(file, 'utf8');
      return { text, at: stat.mtime.toISOString(), path: file, etag: etagOf(text) };
    })
    // The user's edit of the runbook; `etag` is the version the editor started from (409 when the agent wrote it again).
    .put(`${BASE}/changes/:change/env/runbook`, async ({ params, body }): Promise<{ etag: string }> => {
      const input = jsonBody<{ text?: unknown; etag?: unknown; force?: unknown }>(body);
      if (typeof input.text !== 'string') throw new HttpError(400, 'text is required');
      if (input.text.length > MAX_RUNBOOK) throw new HttpError(413, 'RUNBOOK.md is too large');
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      if (files.archived) throw new HttpError(409, 'The change is archived.');
      const file = path.join(deps.runner.envFolder(scope.id, files.name), RUNBOOK);
      const current = await fs.readFile(file, 'utf8').catch(() => null);
      if (current === null) throw new HttpError(404, 'There is no RUNBOOK.md yet: the Local env stage writes it.');
      if (input.force !== true && input.etag !== etagOf(current)) throw new HttpError(409, 'RUNBOOK.md changed on disk since it was opened. Reload it to see the new version.');
      await fs.writeFile(file, input.text, 'utf8');
      return { etag: etagOf(input.text) };
    })
    // One runbook per code repo and environment: `{env folder}/runbooks/<repo>.<env>.md`, `?env=local|k8s` (default local).
    // Same etag, conflict and size rules as the shared one.
    .get(`${BASE}/changes/:change/env/runbooks/:repo`, async ({ params, url }): Promise<{ text: string; at: string; path: string; etag: string }> => {
      const file = await repoRunbookOf(params.id!, params.change, params.repo, url.searchParams.get('env') ?? 'local');
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) throw new HttpError(404, 'This repo has no runbook for this environment yet: generate it with AI.');
      if (stat.size > MAX_RUNBOOK) throw new HttpError(413, 'The runbook is too large to show');
      const text = await fs.readFile(file, 'utf8');
      return { text, at: stat.mtime.toISOString(), path: file, etag: etagOf(text) };
    })
    // `etag` is the version the editor started from; without one (a runbook that does not exist yet) the file is created.
    .put(`${BASE}/changes/:change/env/runbooks/:repo`, async ({ params, body, url }): Promise<{ etag: string }> => {
      const input = jsonBody<{ text?: unknown; etag?: unknown; force?: unknown }>(body);
      if (typeof input.text !== 'string') throw new HttpError(400, 'text is required');
      if (input.text.length > MAX_RUNBOOK) throw new HttpError(413, 'The runbook is too large');
      const { files } = await load(params.id!, params.change);
      if (files.archived) throw new HttpError(409, 'The change is archived.');
      const file = await repoRunbookOf(params.id!, params.change, params.repo, url.searchParams.get('env') ?? 'local');
      const current = await fs.readFile(file, 'utf8').catch(() => null);
      if (current === null) {
        if (input.etag) throw new HttpError(404, 'This runbook is gone: reload to see what is on disk.');
      } else if (input.force !== true && input.etag !== etagOf(current)) {
        throw new HttpError(409, 'This runbook changed on disk since it was opened. Reload it to see the new version.');
      }
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, input.text, 'utf8');
      return { etag: etagOf(input.text) };
    })
    // The change's env.json (the manifest of `{env folder}/env.json`), as text for the editor: the same etag, conflict
    // and size rules as the runbooks. A save is judged by the app's own reader, so a file it cannot read never lands.
    .get(`${BASE}/changes/:change/env/manifest`, async ({ params }): Promise<{ text: string; at: string; path: string; etag: string }> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      const file = path.join(deps.runner.envFolder(scope.id, files.name), MANIFEST);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) throw new HttpError(404, 'There is no env.json yet: the Local env stage writes it.');
      if (stat.size > MAX_RUNBOOK) throw new HttpError(413, 'env.json is too large to show');
      const text = await fs.readFile(file, 'utf8');
      return { text, at: stat.mtime.toISOString(), path: file, etag: etagOf(text) };
    })
    .put(`${BASE}/changes/:change/env/manifest`, async ({ params, body }): Promise<{ etag: string }> => {
      const input = jsonBody<{ text?: unknown; etag?: unknown; force?: unknown }>(body);
      if (typeof input.text !== 'string') throw new HttpError(400, 'text is required');
      if (input.text.length > MAX_RUNBOOK) throw new HttpError(413, 'env.json is too large');
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      if (files.archived) throw new HttpError(409, 'The change is archived.');
      const dir = deps.runner.envFolder(scope.id, files.name);
      const file = path.join(dir, MANIFEST);
      const current = await fs.readFile(file, 'utf8').catch(() => null);
      if (current === null) {
        if (input.etag) throw new HttpError(404, 'env.json is gone: reload to see what is on disk.');
      } else if (input.force !== true && input.etag !== etagOf(current)) {
        throw new HttpError(409, 'env.json changed on disk since it was opened. Reload it to see the new version.');
      }
      // The app's reader is the judge: a malformed file is refused with its reason, and the one on disk stays as it was.
      const parsed = parseManifest(input.text);
      if (!parsed.manifest) throw new HttpError(400, parsed.error);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(file, input.text, 'utf8');
      return { etag: etagOf(input.text) };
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
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      const readings = files.archived ? [] : await deps.runner.codeReadings(scope, root, files).catch(() => []);
      const folder = deps.runner.reviewFolder(scope.id, files.name);
      return listReviews(files.name, folder, readings, readRuns(folder), readings.map(toCodeState));
    })
    .get(`${BASE}/changes/:change/reviews/:name`, async ({ params }): Promise<ChangeReviewText> => {
      const { scope, root } = rootOf(params.id!, params.change);
      const files = await changeDetail(root, readSchema(root), params.change);
      return readReview(deps.runner.reviewFolder(scope.id, files.name), params.name);
    })
    .get(`${BASE}/changes/:change/git`, async ({ params, url }) => {
      // One entry per repo of the change: the git state of its checkout on the change's branch, for the Source control columns.
      const { repos } = await load(params.id!, params.change, true);
      const fresh = url.searchParams.get('fresh') === '1';
      const dirs = repos.repos
        .map((target) => (target.dir && fsSync.existsSync(target.dir) ? target.dir : null))
        .filter((dir): dir is string => !!dir);
      // Ahead/behind come from the local remote-tracking refs: fetch origin before reading. An explicit refresh waits for
      // the fetch; a poll only starts a throttled background fetch and answers with the refs it has now.
      if (fresh) await Promise.all(dirs.map((dir) => fetchOriginThrottled(dir, { now: true })));
      else for (const dir of dirs) void fetchOriginThrottled(dir);
      const columns = await Promise.all(repos.repos.map(async (target): Promise<ChangeGitColumn> => {
        const dir = target.dir && fsSync.existsSync(target.dir) ? target.dir : null;
        const marks = target.host && target.repo && target.pr ? deps.prComments?.marks(target.host, target.repo, target.pr.number) ?? {} : {};
        const [status, pr] = await Promise.all([
          dir ? repoStatus(dir, { fresh }).catch(() => null) : null,
          withOpenComments(target.host, target.repo, target.pr, marks),
        ]);
        return {
          name: target.name,
          remoteRepo: target.repo,
          self: target.self,
          scopeId: target.scopeId,
          dir,
          note: dir ? null : target.note ?? 'No checkout for this change yet: Prepare it in the Code row.',
          repo: dir && status ? { sessionId: null, path: dir, ...status, pr, closedPr: null, host: target.host, repo: target.repo } : null,
          pr,
        };
      }));
      return { change: repos.change, branch: repos.branch, columns };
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
          entry.open = entry.comments.items.filter(isOpenComment).length;
        } catch (error) {
          entry.error = error instanceof Error ? error.message : String(error);
        }
      }));
      return { change: files.name, prs: entries };
    })
    .get(`${BASE}/changes/:change/pr-comments/code`, async ({ params, url }): Promise<PrCodeWindow> => {
      const { root, repos } = await load(params.id!, params.change, true);
      const entry = prEntries(root, repos).find((item) => item.name === url.searchParams.get('name'));
      if (!entry?.dir || entry.error) throw new HttpError(409, entry?.error ?? 'That repo has no checkout for this change.');
      const from = Number(url.searchParams.get('from'));
      const to = Number(url.searchParams.get('to'));
      if (!Number.isFinite(from) || !Number.isFinite(to)) throw new HttpError(400, 'from and to must be line numbers.');
      return readCodeWindow(entry.dir, url.searchParams.get('path') ?? '', from, to);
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

  return { summary, snapshot: (scopeId, change) => snapshots.get(snapshotKey(scopeId, change)) ?? null };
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
