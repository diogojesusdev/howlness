import { readFileTimes } from './file-times.js';
import type { ChangeDetail, ChangeNextSteps, ChangeReport, ChecksReport, NextStepEvent, Scope, SessionSummary } from '@howlness/protocol';
import { readManifest } from '../../env/localenv.js';
import { HttpError, type ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import type { ClusterLinks } from './cluster-links.js';
import type { OpenSpecDetector } from './detect.js';
import { changeInvalidations } from './invalidations.js';
import { nextStepCandidates, type CandidateRole } from './next-candidates.js';
import { recentReport, recentReportEvents } from './report-gather.js';
import { repoTargetKey, type TargetRepos } from './repos.js';
import { changeRef, type StageRunner } from './runner.js';
import { readSchema } from './schema.js';
import { hasSynced, stageFinished } from './stages.js';

/**
 * Reads what the pure invalidation and rule-table modules compare (file times, code changes, the repos' report) and
 * returns both, for `openspec_status`, `suggest_next_steps` and the `next-steps` route.
 */

export { readFileTimes };
/** A repos report this recent is reused instead of asking GitHub again. */
export const REPORT_REUSE_MS = 3 * 60_000;

/** The files the invalidations compare: every artifact's files, and a review.md or verify.md the schema leaves out. */
const changeFilePaths = (detail: ChangeDetail): string[] => [...new Set([
  ...detail.artifacts.flatMap((artifact) => artifact.paths),
  ...detail.documents.filter((doc) => doc.name === 'review.md' || doc.name === 'verify.md').map((doc) => doc.path),
])];

export interface NextStepSources {
  runner: Pick<StageRunner, 'detail' | 'checks' | 'envFolder'>;
  /** Reads the repos' report now (GitHub and git); used only when `readRepos` asks for it. */
  report?: (scope: Scope, root: string, change: string) => Promise<ChangeReport>;
  /** The change's code repos, their deploy flags and manual deploy marks (for the deploy facts). */
  repos?: Pick<TargetRepos, 'deployTargets' | 'resolve' | 'manualDeploys'>;
  /** When the change's K8s env cluster links were last set (for the deploy facts). */
  clusterLinks?: Pick<ClusterLinks, 'lastLinkedAt'>;
}

export interface NextStepOptions {
  stage?: string | null;
  role?: CandidateRole;
  event?: NextStepEvent | null;
  /** Read the repos' pull requests and CI now when no recent read exists (slow: it asks GitHub). */
  readRepos?: boolean;
  /** How long `readRepos` may wait for GitHub before the answer goes on without the repo facts. */
  reportTimeoutMs?: number;
  /** Already read by the caller: skips reading them again. */
  detail?: ChangeDetail;
  checks?: ChecksReport;
  now?: Date;
}

export async function changeNextSteps(sources: NextStepSources, scope: Scope, root: string, change: string, options: NextStepOptions = {}): Promise<ChangeNextSteps & { detail: ChangeDetail; checks: ChecksReport }> {
  const schema = readSchema(root);
  const detail = options.detail ?? await sources.runner.detail(scope, root, schema, change);
  const checks = options.checks ?? await sources.runner.checks(scope, root, schema, detail.name);
  let report = recentReport(scope.id, detail.name, REPORT_REUSE_MS);
  if (!report && options.readRepos && sources.report) {
    report = await withinMs(sources.report(scope, root, detail.name), options.reportTimeoutMs ?? 20_000).catch(() => null);
  }
  const fileTimes = await readFileTimes(root, changeFilePaths(detail)).catch(() => ({}));
  const deploy = await deployInput(sources, scope, root, detail);
  const invalidations = changeInvalidations({ detail, fileTimes, code: checks.code, checks: checks.checks, repos: report?.repos ?? null, deploys: deploy.places, manual: deploy.manual, linkedAt: deploy.linkedAt });
  const stage = options.stage ?? null;
  const candidates = nextStepCandidates({
    change: detail.name,
    stage,
    role: options.role ?? (stage ? 'stage' : 'change master'),
    detail,
    checks: checks.checks,
    invalidations,
    repos: report?.repos ?? null,
    synced: hasSynced(detail.sessions),
    lastEvent: options.event ?? (report ? recentReportEvents(scope.id, detail.name)[0] ?? null : null),
  });
  return { change: detail.name, readAt: (options.now ?? new Date()).toISOString(), stage, invalidations, candidates, reposRead: !!report, detail, checks };
}

const withinMs = <T>(promise: Promise<T>, ms: number): Promise<T> => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('timed out')), ms);
  timer.unref?.();
  promise.then(resolve, reject).finally(() => clearTimeout(timer));
});

/**
 * The repos whose deploy mode is 'push' (as the code and report name them), the ones set to 'manual' with their deploy
 * marks, and when the change's K8s env cluster links were last set. A repo with no chosen deploy mode is in neither.
 * Empty until the change has cluster links set.
 */
async function deployInput(sources: NextStepSources, scope: Scope, root: string, detail: ChangeDetail): Promise<{ places: string[]; manual: Record<string, number | null>; linkedAt: number | null }> {
  if (!sources.repos || !sources.clusterLinks) return { places: [], manual: {}, linkedAt: null };
  const manifest = await readManifest(sources.runner.envFolder(scope.id, detail.name)).catch(() => null);
  const k8sLinks = manifest?.manifest?.links.filter((link) => link.type === 'configmap').length ?? 0;
  if (!k8sLinks) return { places: [], manual: {}, linkedAt: null };
  const linkedAt = sources.clusterLinks.lastLinkedAt(scope.id, detail.name);
  if (!linkedAt) return { places: [], manual: {}, linkedAt: null };
  const resolved = await sources.repos.resolve(scope, root, changeRef(root, detail), { prs: false }).catch(() => null);
  if (!resolved?.repos?.length) return { places: [], manual: {}, linkedAt: null };
  const marks = sources.repos.manualDeploys(scope, detail.name);
  const places: string[] = [];
  const manual: Record<string, number | null> = {};
  for (const item of resolved.repos) {
    const names = [item.name, ...(item.repo ? [item.repo] : [])];
    if (item.deployMode === 'push') places.push(...names);
    else if (item.deployMode === 'manual') {
      const key = item.target ? repoTargetKey(item.target) : null;
      const mark = key ? marks[key] ?? null : null;
      for (const name of names) manual[name] = mark;
    }
  }
  return { places: [...new Set(places)], manual, linkedAt };
}

/**
 * What just happened, for a session that is about to end its turn: code it changed during the turn (any code place
 * newer than the turn's start), else for a stage session its own stage finishing, else for the Change Master the newest
 * stage session that finished after the master's previous turn.
 */
export function turnEvent(input: { self: SessionSummary | null; stage: string | null; turnStartedAt: number | null; code: ChecksReport['code']; sessions: SessionSummary[] }): NextStepEvent | null {
  const { turnStartedAt, stage } = input;
  if (turnStartedAt) {
    const edited = input.code.filter((place) => !place.error && place.changedAt && Date.parse(place.changedAt) > turnStartedAt).map((place) => place.name);
    if (edited.length) return { kind: 'code_edited', stage, repos: edited };
  }
  if (stage) return { kind: 'stage_finished', stage };
  const since = Date.parse(input.self?.lastTurnEndedAt ?? '') || 0;
  const finished = input.sessions
    .filter((session) => session.openspec?.stage && session.id !== input.self?.id && stageFinished(session))
    .map((session) => ({ stage: session.openspec!.stage!, at: Date.parse(session.lastTurnEndedAt ?? '') || 0 }))
    .filter((item) => item.at > since)
    .sort((a, b) => b.at - a.at)[0];
  return finished ? { kind: 'stage_finished', stage: finished.stage } : null;
}

/** GET …/openspec/changes/:change/next-steps[?stage=Apply&repos=0]: what may be out of date and the ranked next steps. */
export function registerNextStepsRoute(server: ApiServer, deps: { scopes: ScopeStore; detector: OpenSpecDetector; sources: NextStepSources }): void {
  server.get('/api/scopes/:id/openspec/changes/:change/next-steps', async ({ params, url }): Promise<ChangeNextSteps> => {
    const scope = deps.scopes.get(params.id!);
    if (!scope) throw new HttpError(404, 'scope not found');
    const root = deps.detector.changeRoot(scope, params.change);
    if (!root) throw new HttpError(404, 'This folder is not an OpenSpec root (no openspec/ folder).');
    const stage = url.searchParams.get('stage')?.trim() || null;
    const { detail: _detail, checks: _checks, ...answer } = await changeNextSteps(deps.sources, scope, root, params.change!, { stage, readRepos: url.searchParams.get('repos') !== '0' });
    return answer;
  });
}
