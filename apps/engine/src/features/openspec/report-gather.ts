import fs from 'node:fs';
import path from 'node:path';
import type { ChangeReport, NextStepEvent, Scope } from '@howlness/protocol';
import { exec } from '../../exec.js';
import { repoStatus, unpushedCount } from '../../git.js';
import { HttpError, type ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import type { OpenSpecDetector } from './detect.js';
import type { PrCommentsService } from '../../source-control.js';
import type { PrStanding } from '../../github.js';
import type { TargetRepos } from './repos.js';
import { buildReport, repoInputs, specsInput, type RepoFacts } from './report.js';
import { readFileTimes } from './file-times.js';
import { reportEvents } from './report-events.js';
import { changeRef, type StageRunner } from './runner.js';
import { changeDetail } from './changes.js';
import { readSchema } from './schema.js';

/** A remote read that takes longer is given up: a report must not wait on a slow GitHub. */
const REMOTE_TIMEOUT_MS = 20_000;

export interface ReportSources {
  runner: Pick<StageRunner, 'detail' | 'checks'>;
  repos: Pick<TargetRepos, 'resolve'>;
  prComments?: PrCommentsService;
  prChecks?: (host: string, repo: string, number: number) => Promise<Array<{ name: string; state: string; notStarted?: string }>>;
  requiredApprovals?: (host: string, repo: string, base: string) => Promise<{ count: number | null; readable: boolean }>;
  /** How far an open pull request is behind its base (`GitHubHosts.prStanding`). */
  prStanding?: (host: string, repo: string, number: number) => Promise<PrStanding>;
}

const within = <T>(promise: Promise<T>, label: string): Promise<T> => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`${label} took too long`)), REMOTE_TIMEOUT_MS);
  timer.unref?.();
  promise.then(resolve, reject).finally(() => clearTimeout(timer));
});

const reason = (error: unknown): string => (error instanceof Error ? error.message.split('\n')[0]! : String(error)).slice(0, 160);

async function lastCommitAt(dir: string): Promise<string | null> {
  const result = await exec('git', ['log', '-1', '--format=%cI'], { cwd: dir });
  return result.code === 0 && result.stdout.trim() ? result.stdout.trim() : null;
}

/** Files under the change's folder that git does not have committed yet. */
async function uncommittedIn(dir: string, folder: string): Promise<number> {
  const result = await exec('git', ['status', '--porcelain', '--', folder], { cwd: dir });
  return result.code === 0 ? result.stdout.split('\n').filter((line) => line.trim()).length : 0;
}

/** GET …/openspec/changes/:change/report: the change's status for the `howl-status` block. */
export function registerReportRoute(server: ApiServer, deps: { scopes: ScopeStore; detector: OpenSpecDetector; sources: ReportSources }): void {
  server.get('/api/scopes/:id/openspec/changes/:change/report', async ({ params }): Promise<ChangeReport> => {
    const scope = deps.scopes.get(params.id!);
    if (!scope) throw new HttpError(404, 'scope not found');
    const root = deps.detector.changeRoot(scope, params.change);
    if (!root) throw new HttpError(404, 'This folder is not an OpenSpec root (no openspec/ folder).');
    return gatherReport(deps.sources, scope, root, params.change!);
  });
}

/** The last report read per scope and change, so the next steps can reuse a recent one instead of asking GitHub again. */
const recent = new Map<string, { at: number; report: ChangeReport; events: NextStepEvent[]; eventsAt: number }>();
const RECENT_MAX = 64;
/** What changed between two reads stays news for this long. */
const EVENTS_FRESH_MS = 15 * 60_000;

/** The report of a change read in the last `maxAgeMs`, or null. */
export function recentReport(scopeId: string, change: string, maxAgeMs: number, now = Date.now()): ChangeReport | null {
  const hit = recent.get(`${scopeId}\n${change}`);
  return hit && now - hit.at <= maxAgeMs ? hit.report : null;
}

/** What the last two reads of a change's repos differ in (a push, a pull request, a CI result), while it is still news. */
export function recentReportEvents(scopeId: string, change: string, now = Date.now()): NextStepEvent[] {
  const hit = recent.get(`${scopeId}\n${change}`);
  return hit && now - hit.eventsAt <= EVENTS_FRESH_MS ? hit.events : [];
}

export function rememberReport(scopeId: string, change: string, report: ChangeReport): void {
  const key = `${scopeId}\n${change}`;
  const before = recent.get(key);
  const found = reportEvents(before?.report ?? null, report);
  const now = Date.now();
  recent.delete(key);
  recent.set(key, found.length || !before ? { at: now, report, events: found, eventsAt: now } : { at: now, report, events: before.events, eventsAt: before.eventsAt });
  if (recent.size > RECENT_MAX) recent.delete(recent.keys().next().value!);
}

/** Reads GitHub and git for every code repo of a change and builds its report. Never throws for one repo's trouble. */
export async function gatherReport(sources: ReportSources, scope: Scope, root: string, change: string): Promise<ChangeReport> {
  const schema = readSchema(root);
  const files = await changeDetail(root, schema, change);
  const [detail, checks, repos] = await Promise.all([
    sources.runner.detail(scope, root, schema, files.name),
    sources.runner.checks(scope, root, schema, files.name),
    sources.repos.resolve(scope, root, changeRef(root, files), { prs: true }),
  ]);
  const verify = detail.documents.find((doc) => doc.name === 'verify.md');
  const times = verify ? readFileTimes(root, [verify.path]).catch(() => null) : null;
  const storeName = path.basename(root);
  const empty = (): RepoFacts => ({ comments: null, error: null, checks: null, local: null, specChanged: 0 });
  const inputs = repoInputs(repos, storeName, empty);
  // The specs lane reads the store even before it has a pull request; with one, repoInputs already holds it.
  const specs = specsInput(repos, storeName, empty);
  const reads = specs && !inputs.some((input) => input.self && !input.target) ? [...inputs, specs] : inputs;
  const facts = new Map<string, RepoFacts>();

  await Promise.all(reads.map(async (input) => {
    const found: RepoFacts = { comments: null, error: null, checks: null, local: null, specChanged: 0 };
    const dir = input.self ? root : input.target?.dir ?? null;
    const problems: string[] = [];
    if (dir && fs.existsSync(dir)) {
      try {
        const [status, unpushed, last, spec] = await Promise.all([
          repoStatus(dir),
          unpushedCount(dir),
          lastCommitAt(dir),
          input.self ? uncommittedIn(dir, detail.path) : Promise.resolve(0),
        ]);
        if (!status.error) {
          found.local = { changed: status.changed, unpushed, behind: status.behind, lastCommitAt: last };
          found.specChanged = spec;
        }
      } catch (error) {
        problems.push(reason(error));
      }
    }
    const pr = input.pr;
    if (pr && pr.state === 'OPEN' && input.host && input.repo) {
      const standing = sources.prStanding
        ? within(sources.prStanding(input.host, input.repo, pr.number), 'Reading the branch position').catch(() => null)
        : Promise.resolve(null);
      if (pr.checks?.failing) {
        await within(sources.prChecks?.(input.host, input.repo, pr.number) ?? Promise.resolve(null), 'Reading the checks')
          .then((list) => { found.checks = list; })
          .catch((error: unknown) => { problems.push(`checks: ${reason(error)}`); });
      }
      const onBranch = input.current === repos.branch;
      if (pr.baseRef && sources.requiredApprovals) {
        // Missing admin access is not a problem to report, but it is not "none required" either: the flag says the
        // settings could not be read and the card shows the plain approval count.
        await within(sources.requiredApprovals(input.host, input.repo, pr.baseRef), 'Reading the review rules')
          .then(({ count, readable }) => { found.requiredApprovals = count; found.requiredApprovalsKnown = readable; })
          .catch(() => { found.requiredApprovals = null; found.requiredApprovalsKnown = false; });
      }
      if (sources.prComments && dir && onBranch) {
        await within(sources.prComments.comments({ path: dir, host: input.host, repo: input.repo }), 'Reading the comments')
          .then((comments) => { found.comments = comments; })
          .catch((error: unknown) => { problems.push(`comments: ${reason(error)}`); });
      } else if (pr.state === 'OPEN' && !onBranch) {
        problems.push('comments need a checkout on the change branch');
      }
      found.behindBy = (await standing)?.behindBy ?? null;
    }
    found.error = problems.length ? problems.join('; ') : null;
    facts.set(input.name, found);
  }));

  const factsOf = (name: string) => facts.get(name)!;
  const report = buildReport({
    detail, checks: checks.checks, code: checks.code, verifyAt: verify ? (await times)?.[verify.path] : undefined, branch: repos.branch, repos: repoInputs(repos, storeName, factsOf),
    specs: specsInput(repos, storeName, factsOf),
  });
  rememberReport(scope.id, detail.name, report);
  return report;
}
