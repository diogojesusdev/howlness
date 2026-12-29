import type { DeployRun, DeployWorkflow, DiffFile, PrRefInfo, PullRequest, RepoSuggestion, ReviewPrDetails } from '@howlness/protocol';
import { parseWorkflowDispatch } from './features/openspec/workflows.js';
import { exec } from './exec.js';

/** One row of a pull request's `statusCheckRollup`: a check run (`name`) or a legacy commit status (`context`). */
export interface GhCheck {
  __typename?: string;
  name?: string;
  context?: string;
  workflowName?: string;
  conclusion?: string;
  state?: string;
  status?: string;
  detailsUrl?: string;
  targetUrl?: string;
}

export interface GhPr {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  state: string;
  headRefName?: string;
  baseRefName?: string;
  headRefOid?: string;
  /** MERGEABLE, CONFLICTING or UNKNOWN: GitHub works mergeability out lazily, so a fresh PR often answers UNKNOWN. */
  mergeable?: string;
  body?: string;
  additions?: number;
  deletions?: number;
  files?: { path: string; additions: number; deletions: number }[];
  author?: { login: string; name?: string | null };
  assignees?: { login: string }[];
  statusCheckRollup?: GhCheck[];
  reviews?: { state: string; author?: { login: string; name?: string | null }; url?: string }[];
  reviewThreads?: { isResolved: boolean }[];
  comments?: { totalCount?: number; author?: { login: string }; body?: string; url?: string; createdAt?: string }[];
}

const envFor = (host: string) => (host ? { GH_HOST: host } : {});

async function gh(args: string[], { host = '', input, timeoutMs = 60_000 }: { host?: string; input?: string; timeoutMs?: number } = {}) {
  // Tests point this at a fake `gh` script so no test ever reaches GitHub.
  const stub = process.env.HOWLNESS_GH_STUB?.trim();
  if (stub) return exec(process.execPath, [stub, ...args], { env: envFor(host), input, timeoutMs });
  return exec('gh', args, { env: envFor(host), input, timeoutMs });
}

/** `gh api` prints only the status on stderr; why GitHub refused is in the JSON body it prints on stdout. */
export function ghFailure(result: { stdout: string; stderr: string }): string {
  const status = result.stderr.trim();
  let reason = '';
  try {
    const body = JSON.parse(result.stdout) as { message?: string; errors?: (string | { message?: string })[] };
    reason = (body.errors ?? []).map((error) => (typeof error === 'string' ? error : error.message ?? '')).filter(Boolean).join(' ');
  } catch { /* not a GitHub error body */ }
  return [status, reason].filter(Boolean).join(': ') || result.stdout.trim() || 'gh failed';
}

async function ghJson<T>(args: string[], options: { host?: string; input?: string } = {}): Promise<T> {
  const result = await gh(args, options);
  if (result.code !== 0) throw new Error(ghFailure(result));
  try {
    return JSON.parse(result.stdout) as T;
  } catch {
    throw new Error(`gh returned invalid JSON: ${result.stdout.slice(0, 200)}`);
  }
}

/**
 * A GitHub host name (`github.com`, `acme.ghe.com`, `ghe.local:8443`). An account name such as `octocat` has no dot, so an
 * account that an older version saved as a host is recognised and dropped instead of being queried as one.
 */
export const isGitHubHost = (value: string): boolean => /^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)+(?::\d{1,5})?$/i.test(value) || /^localhost(?::\d{1,5})?$/i.test(value);

/** One readable line of a gh failure: the first non-empty line, with anything that looks like a token blanked out. */
export const ghErrorLine = (error: unknown): string => {
  const text = error instanceof Error ? error.message : String(error);
  const line = text.split('\n').map((part) => part.trim()).find(Boolean) ?? 'gh failed';
  return line.replace(/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '***').slice(0, 240);
};

export async function listHosts(): Promise<string[]> {
  const result = await gh(['auth', 'status']);
  const text = `${result.stdout}\n${result.stderr}`;
  const hosts = new Set<string>();
  for (const match of text.matchAll(/Logged in to (\S+) account/g)) hosts.add(match[1]!);
  // Older gh prints "Logged in to HOST as USER". (A bare `account USER (` is the user, never a host.)
  for (const match of text.matchAll(/Logged in to (\S+) as /g)) hosts.add(match[1]!);
  return [...hosts].filter(isGitHubHost);
}

interface GhRepo {
  full_name?: string;
  description?: string | null;
  private?: boolean;
}

/** `gh api` is told its host on the command line as well as through GH_HOST, so a stray GH_HOST in the environment cannot redirect it. */
const hostnameArgs = (host: string) => (host ? ['--hostname', host] : []);

const toSuggestion = (host: string) => (repo: GhRepo): RepoSuggestion | null =>
  repo.full_name && /^[\w.-]+\/[\w.-]+$/.test(repo.full_name)
    ? { host, repo: repo.full_name, ...(repo.description ? { description: repo.description } : {}), ...(repo.private ? { private: true } : {}) }
    : null;

/** GitHub refused a call because the account used up its allowance for it; `resetAt` (epoch ms) is when it is back. */
export class RateLimited extends Error {
  constructor(readonly resource: 'search' | 'core', readonly resetAt: number) {
    super(`rate limited until ${new Date(resetAt).toISOString()}`);
  }
}

const RATE_LIMIT_FALLBACK_MS = 60_000;

/** A gh failure that is a rate limit, with when it ends: read from GitHub's allowance report, else a minute from now. */
async function asRateLimited(host: string, resource: 'search' | 'core', error: unknown): Promise<RateLimited | null> {
  if (!/rate limit|\(HTTP 429\)/i.test(error instanceof Error ? error.message : String(error))) return null;
  const now = Date.now();
  let resetAt = now + RATE_LIMIT_FALLBACK_MS;
  try {
    // The report itself is not counted against any allowance, so it can be asked for while one is used up.
    const report = await gh(['api', 'rate_limit', ...hostnameArgs(host)], { host, timeoutMs: 10_000 });
    const entry = (JSON.parse(report.stdout) as { resources?: Record<string, { remaining?: number; reset?: number }> }).resources?.[resource];
    if (report.code === 0 && entry?.remaining === 0 && entry.reset) resetAt = entry.reset * 1000;
  } catch { /* the fallback stands */ }
  return new RateLimited(resource, Math.min(Math.max(resetAt, now + 5_000), now + 10 * 60_000));
}

/** Which GitHub allowance a repo lookup spends: the search one for typed text, the ordinary one for the recent list. */
export const repoResource = (query: string): 'search' | 'core' => (query.trim().replace(/\.git$/, '') ? 'search' : 'core');

/**
 * Repos on `host` that the signed-in account can see, for the Add form's select box.
 * No text: the account's most recently pushed repos. Text: GitHub search by name, where
 * `owner/part` narrows the search to that owner. Throws the gh error when the host fails,
 * and `RateLimited` when GitHub said the allowance for that kind of call is used up.
 */
export async function suggestRepos({ host, query, limit = 30 }: { host: string; query: string; limit?: number }): Promise<RepoSuggestion[]> {
  try {
    return await fetchRepos({ host, query, limit });
  } catch (error) {
    throw (await asRateLimited(host, repoResource(query), error)) ?? error;
  }
}

async function fetchRepos({ host, query, limit }: { host: string; query: string; limit: number }): Promise<RepoSuggestion[]> {
  const text = query.trim().replace(/\.git$/, '');
  const pick = toSuggestion(host);
  if (!text) {
    const list = await ghJson<GhRepo[]>(['api', '-X', 'GET', 'user/repos', '-f', `per_page=${limit}`, '-f', 'sort=pushed', '-f', 'affiliation=owner,collaborator,organization_member', ...hostnameArgs(host)], { host });
    return list.map(pick).filter((item): item is RepoSuggestion => !!item);
  }
  const slash = text.indexOf('/');
  const owner = slash >= 0 ? text.slice(0, slash) : '';
  const name = slash >= 0 ? text.slice(slash + 1) : text;
  // Keep the search to characters a repo name or owner can have, so the text cannot add qualifiers.
  const clean = (value: string) => value.replace(/[^\w.-]/g, '');
  const q = [clean(name) ? `${clean(name)} in:name` : '', clean(owner) ? `user:${clean(owner)}` : ''].filter(Boolean).join(' ');
  if (!q) return [];
  const found = await ghJson<{ items?: GhRepo[] }>(['api', '-X', 'GET', 'search/repositories', '-f', `q=${q}`, '-f', `per_page=${limit}`, ...hostnameArgs(host)], { host });
  return (found.items ?? []).map(pick).filter((item): item is RepoSuggestion => !!item);
}

export async function ghAvailable(): Promise<boolean> {
  const result = await gh(['--version'], { timeoutMs: 10_000 });
  return result.code === 0;
}

export async function prForBranch({ host, repo, branch }: { host: string; repo: string; branch: string }): Promise<PullRequest | null> {
  const result = await gh([
    'pr', 'list',
    '--repo', `${host}/${repo}`,
    '--head', branch,
    '--state', 'all',
    '--limit', '1',
    '--json', 'number,title,url,isDraft,state,headRefName,baseRefName,mergeable,statusCheckRollup,reviews',
  ], { host });
  if (result.code !== 0) return null;
  let list: GhPr[] = [];
  try {
    list = JSON.parse(result.stdout) as GhPr[];
  } catch {
    return null;
  }
  const pr = list[0];
  return pr ? toPullRequest(await withCurrentChecks(pr, host, repo)) : null;
}

/** What a workflow run is: which workflow file it belongs to and what triggered it. */
export interface ActionsRun { workflow: number; event: string }

const ACTIONS_JOB = /\/actions\/runs\/(\d+)\/job\/(\d+)/;
/** More runs than this to describe means something is off; the rows are then left as GitHub lists them. */
const MAX_RUN_LOOKUPS = 20;

function actionsJob(check: GhCheck): { run: number; job: number; group: string } | null {
  if ((check.__typename && check.__typename !== 'CheckRun') || !check.name || !check.workflowName) return null;
  const found = ACTIONS_JOB.exec(check.detailsUrl ?? '');
  if (!found) return null;
  return { run: Number(found[1]), job: Number(found[2]), group: `${check.workflowName}\u0000${check.name}` };
}

/**
 * GitHub keeps the check runs of every superseded workflow run (a re-run, or a newer run of the same workflow) next to the
 * current ones, so a head that was re-run once lists each job twice: the stale failure and the passing re-run. Only the
 * latest run of a job is the check; the rows below it are history, and counting them reports failures that no longer exist.
 *
 * A row is an Actions job when its link carries `actions/runs/<run>/job/<job>` and it names its workflow. Two such rows are the
 * same check when they share the workflow, the job name and, read from the run itself, the workflow id and the event
 * (a push run and a pull request run of one workflow are different checks). The later one is the one with the greater run id,
 * then the greater job id (a re-run keeps its run id and gets new job ids); never the input order, the status or the finish
 * time, because an older run may well finish last. Everything that cannot be placed stays: a legacy status, another app's check,
 * a row without a readable link, and any run GitHub would not describe. Ambiguity keeps the row; it never becomes success.
 */
export async function currentChecks(checks: GhCheck[], describeRun: (run: number) => Promise<ActionsRun | null>): Promise<GhCheck[]> {
  const jobs = checks.map(actionsJob);
  const groups = new Map<string, number[]>();
  jobs.forEach((job, index) => { if (job) groups.set(job.group, [...(groups.get(job.group) ?? []), index]); });
  const repeated = [...groups.values()].filter((members) => new Set(members.map((index) => `${jobs[index]!.run}/${jobs[index]!.job}`)).size > 1);
  if (!repeated.length) return checks;
  const runs = [...new Set(repeated.flatMap((members) => members.map((index) => jobs[index]!.run)))];
  if (runs.length > MAX_RUN_LOOKUPS) return checks;
  const described = new Map(await Promise.all(runs.map(async (run) => [run, await describeRun(run).catch(() => null)] as const)));
  const superseded = new Set<number>();
  for (const members of repeated) {
    const same = new Map<string, number[]>();
    for (const index of members) {
      const run = described.get(jobs[index]!.run);
      if (run) same.set(`${run.workflow}\u0000${run.event}`, [...(same.get(`${run.workflow}\u0000${run.event}`) ?? []), index]);
    }
    for (const rows of same.values()) {
      const latest = rows.reduce((best, index) => {
        const a = jobs[index]!;
        const b = jobs[best]!;
        return a.run > b.run || (a.run === b.run && a.job > b.job) ? index : best;
      });
      for (const index of rows) {
        const a = jobs[index]!;
        const b = jobs[latest]!;
        if (a.run !== b.run || a.job !== b.job) superseded.add(index);
      }
    }
  }
  return checks.filter((_, index) => !superseded.has(index));
}

const runCache = new Map<string, ActionsRun>();

/** One workflow run's identity. A run never changes it, so an answer is kept; an unreadable one is not, and the rows stay. */
async function describeActionsRun(host: string, repo: string, run: number): Promise<ActionsRun | null> {
  const key = `${host}/${repo}#${run}`;
  const known = runCache.get(key);
  if (known) return known;
  const result = await gh(['api', `repos/${repo}/actions/runs/${run}`, ...hostnameArgs(host)], { host, timeoutMs: 15_000 }).catch(() => null);
  if (result?.code !== 0) return null;
  try {
    const body = JSON.parse(result.stdout) as { workflow_id?: unknown; event?: unknown };
    if (typeof body.workflow_id !== 'number' || typeof body.event !== 'string' || !body.event) return null;
    if (runCache.size >= 500) runCache.clear();
    const value = { workflow: body.workflow_id, event: body.event };
    runCache.set(key, value);
    return value;
  } catch {
    return null;
  }
}

/** The pull request with only its current checks, so every count and every list drawn from it agrees. */
async function withCurrentChecks(pr: GhPr, host: string, repo: string): Promise<GhPr> {
  if ((pr.statusCheckRollup?.length ?? 0) < 2) return pr;
  return { ...pr, statusCheckRollup: await currentChecks(pr.statusCheckRollup!, (run) => describeActionsRun(host, repo, run)) };
}

/** True only when GitHub said so: UNKNOWN (it computes mergeability lazily) is not a clean merge. */
const conflicts = (pr: GhPr): boolean => pr.mergeable?.toUpperCase() === 'CONFLICTING';

export function toPullRequest(pr: GhPr): PullRequest {
  const checks = (pr.statusCheckRollup ?? []).reduce((acc, check) => {
    const state = (check.conclusion || check.state || check.status || '').toLowerCase();
    if (['success', 'neutral', 'skipped'].includes(state)) acc.passing += 1;
    else if (['failure', 'timed_out', 'cancelled', 'action_required'].includes(state)) acc.failing += 1;
    else acc.pending += 1;
    return acc;
  }, { passing: 0, failing: 0, pending: 0 });
  const reviews = [...latestReviews(pr.reviews ?? []).values()];
  const reviewStates = reviews.map((item) => item.state);
  const review = reviewStates.includes('CHANGES_REQUESTED')
    ? 'changes_requested'
    : reviewStates.includes('APPROVED')
      ? 'approved'
      : reviewStates.length ? 'pending' : null;
  return {
    number: pr.number,
    title: pr.title,
    url: pr.url,
    draft: pr.isDraft,
    state: pr.state,
    headRef: pr.headRefName,
    baseRef: pr.baseRefName,
    ...(pr.author?.login ? { author: { login: pr.author.login, name: pr.author.name ?? null } } : {}),
    checks,
    review,
    ...(conflicts(pr) ? { conflict: true } : {}),
    ...(pr.reviews && { approvers: reviews
      .flatMap((entry) => entry.state === 'APPROVED'
        ? [{ login: entry.author.login, ...(entry.author.name && { name: entry.author.name }) }]
        : []) }),
  };
}

export async function prView({ host, repo, number }: { host: string; repo: string; number: number }): Promise<GhPr> {
  const pr = await ghJson<GhPr>([
    'pr', 'view', String(number),
    '--repo', `${host}/${repo}`,
    '--json', 'number,title,url,isDraft,state,author,assignees,headRefName,baseRefName,headRefOid,mergeable,body,additions,deletions,files,statusCheckRollup,reviews,comments',
  ], { host });
  return withCurrentChecks(pr, host, repo);
}

/** The light view behind a PR chip's hover card: title, state and check totals, no body or files. */
export async function prSummary({ host, repo, number }: { host: string; repo: string; number: number }): Promise<PrRefInfo> {
  const pr = await withCurrentChecks(await ghJson<GhPr>([
    'pr', 'view', String(number),
    '--repo', `${host}/${repo}`,
    '--json', 'number,title,url,isDraft,state,mergeable,statusCheckRollup,reviews',
  ], { host }), host, repo);
  const { checks, review } = toPullRequest(pr);
  return {
    host, repo, number: pr.number, title: pr.title, url: pr.url, state: pr.state, draft: pr.isDraft,
    ...(checks ? { checks } : {}), ...(conflicts(pr) ? { conflict: true } : {}), review: review ?? null,
  };
}

/** What the sidebar's related pull requests show of one PR: its state, approvals and how far its branch is behind the base. */
export interface PrStanding {
  number: number;
  title: string;
  url: string;
  state: string;
  draft: boolean;
  base: string | null;
  approvals: number;
  /** Commits the base has that the head lacks; null when the PR is not open or the comparison failed. */
  behindBy: number | null;
  /** Merging it would conflict with its base. */
  conflict: boolean;
}

export async function prStanding({ host, repo, number }: { host: string; repo: string; number: number }): Promise<PrStanding> {
  const pr = await ghJson<GhPr>([
    'pr', 'view', String(number),
    '--repo', `${host}/${repo}`,
    '--json', 'number,title,url,isDraft,state,baseRefName,headRefOid,mergeable,reviews',
  ], { host });
  const { approvers } = toPullRequest(pr);
  let behindBy: number | null = null;
  if (pr.state === 'OPEN' && pr.baseRefName && pr.headRefOid) {
    const base = encodeURI(pr.baseRefName).replace(/[?#]/g, (char) => encodeURIComponent(char));
    // per_page=1 keeps the answer small: only the counts are read.
    const compared = await gh(['api', '-X', 'GET', `repos/${repo}/compare/${base}...${pr.headRefOid}`, '-f', 'per_page=1', ...hostnameArgs(host)], { host });
    if (compared.code === 0) {
      try {
        const value = Number((JSON.parse(compared.stdout) as { behind_by?: number }).behind_by);
        if (Number.isFinite(value)) behindBy = value;
      } catch {
        // an unreadable answer leaves the count unknown
      }
    }
  }
  return {
    number: pr.number, title: pr.title, url: pr.url, state: pr.state, draft: pr.isDraft,
    base: pr.baseRefName ?? null, approvals: approvers?.length ?? 0, behindBy, conflict: conflicts(pr),
  };
}

/**
 * The approving reviews a base branch requires, from its classic branch protection and its rulesets (the larger wins).
 * `known` is false when a read failed for a reason other than missing access (network, timeout), so the caller does
 * not remember it. `readable` is false when the answer is a settled "could not read": a protected branch whose classic
 * protection is unreadable (403/404 without repo admin) and whose rulesets name no requirement — the branch may well
 * require reviews that this token cannot see, so the caller must not say "none required".
 */
export async function requiredApprovals({ host, repo, base }: { host: string; repo: string; base: string }): Promise<{ count: number | null; known: boolean; readable: boolean }> {
  const branch = encodeURI(base).replace(/[?#]/g, (char) => encodeURIComponent(char));
  const [protection, rules] = await Promise.all([
    gh(['api', `repos/${repo}/branches/${branch}/protection/required_pull_request_reviews`], { host }),
    gh(['api', `repos/${repo}/rules/branches/${branch}`], { host }),
  ]);
  const counts: number[] = [];
  let known = true;
  const settled = (result: { code: number; stderr: string }) => result.code !== 0 && /\bHTTP (401|403|404)\b/.test(result.stderr);
  if (protection.code === 0) {
    try { counts.push(Number((JSON.parse(protection.stdout) as { required_approving_review_count?: number }).required_approving_review_count ?? 0)); } catch { known = false; }
  } else if (!settled(protection)) known = false;
  if (rules.code === 0) {
    try {
      for (const rule of JSON.parse(rules.stdout) as { type?: string; parameters?: { required_approving_review_count?: number } }[]) {
        if (rule.type === 'pull_request') counts.push(Number(rule.parameters?.required_approving_review_count ?? 0));
      }
    } catch { known = false; }
  } else if (!settled(rules)) known = false;
  const most = Math.max(0, ...counts.filter(Number.isFinite));
  if (most > 0) return { count: most, known, readable: true };
  if (!known) return { count: null, known: false, readable: false };
  // No rule was read. Both settings read cleanly: the branch genuinely requires none.
  if (protection.code === 0 && rules.code === 0) return { count: null, known: true, readable: true };
  // One of them could not be read (403/404 without admin): an unprotected branch has nothing hidden, so ask the cheap way.
  const branchRead = await gh(['api', `repos/${repo}/branches/${branch}`], { host }).catch(() => ({ code: 1, stdout: '', stderr: '' }));
  let isProtected: boolean | null = null;
  if (branchRead.code === 0) {
    try { isProtected = (JSON.parse(branchRead.stdout) as { protected?: boolean }).protected === true; } catch { isProtected = null; }
  }
  return { count: null, known: true, readable: isProtected === false };
}

/**
 * The workflows of a repo that can be dispatched by hand (`on: workflow_dispatch`), with their inputs, as they are on
 * `ref` — the branch a dispatch runs on — so a workflow or input added or changed on a feature branch is what the
 * picker shows. `actions/workflows` only ever lists the default branch; its ids, names and enabled/disabled state are
 * kept where a file matches, and the files themselves come from `.github/workflows` at `ref`.
 */
export async function dispatchableWorkflows({ host, repo, ref }: { host: string; repo: string; ref?: string }): Promise<DeployWorkflow[]> {
  const known = await ghJson<{ workflows?: Array<{ id: number; name: string; path: string; state?: string }> }>(
    ['api', `repos/${repo}/actions/workflows`], { host }).catch(() => ({ workflows: [] }));
  const byPath = new Map((known.workflows ?? []).map((workflow) => [workflow.path, workflow]));
  const query = ref ? `?ref=${encodeURIComponent(ref)}` : '';
  let listing: unknown;
  try {
    listing = await ghJson<unknown>(['api', `repos/${repo}/contents/.github/workflows${query}`], { host });
  } catch (error) {
    // No `.github/workflows` on that ref (404): the branch has no workflow to dispatch by hand.
    if (/\bHTTP 404\b|\bNot Found\b/i.test(error instanceof Error ? error.message : String(error))) return [];
    throw error;
  }
  const entries = (Array.isArray(listing) ? listing : [])
    .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
    .map((entry) => ({
      name: typeof entry.name === 'string' ? entry.name : '',
      path: typeof entry.path === 'string' ? entry.path : '',
      type: typeof entry.type === 'string' ? entry.type : '',
    }))
    .filter((entry) => entry.path && (!entry.type || entry.type === 'file') && /\.ya?ml$/i.test(entry.name))
    .sort((a, b) => a.path.localeCompare(b.path));
  const out: DeployWorkflow[] = [];
  for (const entry of entries) {
    const workflow = byPath.get(entry.path);
    if (workflow?.state && workflow.state !== 'active') continue;
    const file = await gh(['api', `repos/${repo}/contents/${encodeURI(entry.path)}${query}`], { host });
    if (file.code !== 0) continue;
    let text: string;
    try { text = Buffer.from(String(JSON.parse(file.stdout).content ?? ''), 'base64').toString('utf8'); } catch { continue; }
    const inputs = parseWorkflowDispatch(text);
    if (inputs) out.push({ id: workflow?.id ?? 0, name: workflow?.name || entry.name.replace(/\.ya?ml$/i, ''), path: entry.path, inputs });
  }
  return out;
}

/** One run of a workflow: its status, conclusion and GitHub address. */
const toRun = (data: { id: number; status?: string; conclusion?: string | null; html_url?: string; created_at?: string }): DeployRun => ({
  id: data.id, status: data.status ?? 'unknown', conclusion: data.conclusion ?? null, url: data.html_url ?? 'https://github.com', createdAt: data.created_at ?? '',
});

/** The newest runs of one workflow on one branch (the dispatch runs), newest first. */
export async function workflowRuns({ host, repo, workflow, ref }: { host: string; repo: string; workflow: string; ref: string }): Promise<DeployRun[]> {
  const query = `branch=${encodeURIComponent(ref)}&event=workflow_dispatch&per_page=10`;
  const data = await ghJson<{ workflow_runs?: Array<{ id: number; status?: string; conclusion?: string | null; html_url?: string; created_at?: string }> }>(
    ['api', `repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/runs?${query}`], { host });
  return (data.workflow_runs ?? []).map(toRun);
}

/** One run of a workflow, by id: its status, conclusion and GitHub address. */
export async function workflowRun({ host, repo, runId }: { host: string; repo: string; runId: number }): Promise<DeployRun> {
  const data = await ghJson<{ id: number; status?: string; conclusion?: string | null; html_url?: string; created_at?: string }>(
    ['api', `repos/${repo}/actions/runs/${runId}`], { host });
  return toRun(data);
}

/**
 * Starts a `workflow_dispatch` workflow on a branch. GitHub takes every input as a string (a boolean as "true" or
 * "false"); a refusal (missing `actions: write`, a required input left empty, an unknown workflow) is thrown with gh's
 * own line. Returns the run id when the host reports it, else finds the newest dispatch run of that workflow and branch.
 */
export async function dispatchWorkflow({ host, repo, workflow, ref, inputs }: {
  host: string; repo: string; workflow: string; ref: string; inputs: Record<string, string>;
}): Promise<{ runId: number | null; url: string | null }> {
  const before = await workflowRuns({ host, repo, workflow, ref }).catch(() => [] as DeployRun[]);
  const body = JSON.stringify({ ref, inputs: Object.fromEntries(Object.entries(inputs).map(([key, value]) => [key, String(value)])) });
  const result = await gh(['api', '--method', 'POST', `repos/${repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`, '--input', '-'], { host, input: body });
  if (result.code !== 0) throw new Error(ghErrorLine(result.stderr || result.stdout) || 'gh failed');
  let reported: { workflow_run_id?: number; html_url?: string } = {};
  try { reported = JSON.parse(result.stdout) as typeof reported; } catch { reported = {}; }
  if (typeof reported.workflow_run_id === 'number') return { runId: reported.workflow_run_id, url: reported.html_url ?? null };
  const seen = new Set(before.map((run) => run.id));
  const after = await workflowRuns({ host, repo, workflow, ref }).catch(() => [] as DeployRun[]);
  const fresh = after.find((run) => !seen.has(run.id)) ?? null;
  return { runId: fresh?.id ?? null, url: fresh?.url ?? null };
}

export async function listPullRequests({ host, repo }: { host: string; repo: string }): Promise<PullRequest[]> {
  const list = await ghJson<GhPr[]>([
    'pr', 'list', '--repo', `${host}/${repo}`, '--state', 'open', '--limit', '100',
    // The author carries the profile name too: "who opened it" is shown by name, not by login.
    '--json', 'number,title,url,isDraft,state,author,headRefName,baseRefName,mergeable',
  ], { host });
  return list.map(toPullRequest);
}

function latestReviews(reviews: NonNullable<GhPr['reviews']>) {
  const latest = new Map<string, { state: string; author: { login: string; name?: string | null }; url?: string }>();
  for (const review of reviews) {
    const state = review.state.toUpperCase();
    if (!review.author?.login || state === 'PENDING') continue;
    const key = review.author.login.toLowerCase();
    const previous = latest.get(key);
    if (state === 'COMMENTED' && previous && previous.state !== 'COMMENTED') continue;
    latest.set(key, { ...review, state, author: review.author });
  }
  return latest;
}

export function reviewPrDetails(pr: GhPr): ReviewPrDetails {
  const latest = latestReviews(pr.reviews ?? []);
  return {
    state: pr.state, draft: pr.isDraft, head: pr.headRefName ?? '', base: pr.baseRefName ?? '',
    body: pr.body ?? '', author: pr.author?.login ?? null,
    assignees: (pr.assignees ?? []).map((person) => person.login),
    reviewers: [...latest.values()].map((review) => ({ login: review.author.login, state: review.state, url: review.url })),
    checks: (pr.statusCheckRollup ?? []).map((check) => ({
      name: check.name ?? check.context ?? 'Check',
      state: check.conclusion || check.state || check.status || 'PENDING',
      url: check.detailsUrl ?? check.targetUrl,
    })),
    comments: (pr.comments ?? []).filter((comment) => comment.body !== undefined).map((comment) => ({
      author: comment.author?.login ?? 'unknown', body: comment.body ?? '', url: comment.url ?? '', createdAt: comment.createdAt ?? '',
    })),
  };
}

/** GitHub's own words when it never started a job: a billing problem, a spending limit, a runner nobody provides. */
const NOT_STARTED = /was not started|not started because|could not be started|billing|spending limit|payments? (?:have|has) failed/i;
const MAX_ANNOTATED = 5;

/**
 * Why GitHub never started some of the failed checks, by check name. A check that never ran is reported as failed, and only
 * its annotation says that nothing was tested. An answer that cannot be read leaves the check as failed.
 */
export async function notStartedReasons({ host, repo, checks }: { host: string; repo: string; checks: Array<{ name: string; state: string; url?: string }> }): Promise<Map<string, string>> {
  const reasons = new Map<string, string>();
  const jobs = checks.flatMap((check) => {
    const job = /\/job\/(\d+)/.exec(check.url ?? '')?.[1];
    return job && ['failure', 'cancelled', 'startup_failure'].includes(check.state.toLowerCase()) ? [{ name: check.name, job }] : [];
  });
  await Promise.all(jobs.slice(0, MAX_ANNOTATED).map(async ({ name, job }) => {
    const result = await gh(['api', `repos/${repo}/check-runs/${job}/annotations`, ...hostnameArgs(host)], { host, timeoutMs: 15_000 }).catch(() => null);
    const message = result?.code === 0 ? notStartedMessage(result.stdout) : null;
    if (message) reasons.set(name, message);
  }));
  return reasons;
}

/** The annotation that says a job never started, or null when the job ran and failed. */
export function notStartedMessage(json: string): string | null {
  try {
    const found = (JSON.parse(json) as Array<{ message?: string }>).find((item) => NOT_STARTED.test(item.message ?? ''));
    return found?.message?.replace(/\s+/g, ' ').trim() || null;
  } catch {
    return null;
  }
}

export async function prDiff({ host, repo, number }: { host: string; repo: string; number: number }): Promise<DiffFile[]> {
  const result = await gh(['pr', 'diff', String(number), '--repo', `${host}/${repo}`], { host, timeoutMs: 90_000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || 'could not read the pull request diff');
  return parseUnifiedDiff(result.stdout);
}

export function parseUnifiedDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let current: DiffFile | null = null;
  for (const line of text.split('\n')) {
    const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (match) {
      if (current) files.push(current);
      current = { path: match[2]!, added: 0, removed: 0, patch: `${line}\n` };
      continue;
    }
    if (!current) continue;
    current.patch += `${line}\n`;
    if (line.startsWith('+') && !line.startsWith('+++')) current.added += 1;
    if (line.startsWith('-') && !line.startsWith('---')) current.removed += 1;
  }
  if (current) files.push(current);
  return files;
}

/** A pull request review comment as the REST API returns it. */
export interface GhReviewComment {
  id: number;
  path: string;
  /** Null when the comment is outdated: later commits changed the code under it. */
  line?: number | null;
  original_line?: number | null;
  position?: number | null;
  original_position?: number | null;
  body: string;
  user?: { login?: string };
  created_at?: string;
  in_reply_to_id?: number;
  node_id?: string;
  html_url?: string;
  commit_id?: string;
  diff_hunk?: string;
}

type PrRef = { host: string; repo: string; number: number };
export interface GhPendingReview { id: number; node_id: string; html_url: string; body: string; state: string }

export async function createPendingReview(ref: PrRef, submission: Omit<ReviewSubmission, 'event'>): Promise<GhPendingReview> {
  const viewer = await viewerLogin({ host: ref.host });
  const existing = await ghJson<Array<GhPendingReview & { user?: { login: string } }>>(
    ['api', `repos/${ref.repo}/pulls/${ref.number}/reviews`, '--paginate'], { host: ref.host });
  if (existing.some((review) => review.state === 'PENDING' && review.user?.login === viewer)) {
    throw new Error('You already have a pending review on GitHub. Finish or discard it there before saving a new draft here.');
  }
  // Omitting event is what makes the review pending: nothing is published.
  return ghJson<GhPendingReview>(['api', '--method', 'POST', `repos/${ref.repo}/pulls/${ref.number}/reviews`, '--input', '-'], {
    host: ref.host,
    input: JSON.stringify({
      body: submission.body ?? '', commit_id: submission.commitId,
      comments: (submission.comments ?? []).map((comment) => ({
        path: comment.path, line: comment.line, side: 'RIGHT', body: comment.body,
        ...(comment.startLine && comment.startLine < comment.line ? { start_line: comment.startLine, start_side: 'RIGHT' } : {}),
      })),
    }),
  });
}

export async function pendingReview(ref: PrRef, id: number): Promise<GhPendingReview | null> {
  const result = await gh(['api', `repos/${ref.repo}/pulls/${ref.number}/reviews/${id}`], { host: ref.host });
  if (result.code === 0) return JSON.parse(result.stdout) as GhPendingReview;
  if (!/\bHTTP 404\b/.test(result.stderr)) throw new Error(result.stderr.trim() || 'Could not read the pending review.');
  // Confirm the PR is still readable before treating a missing review as discarded.
  const reviews = await ghJson<GhPendingReview[]>(['api', `repos/${ref.repo}/pulls/${ref.number}/reviews`, '--paginate'], { host: ref.host });
  const existing = reviews.find((review) => review.id === id);
  if (existing) throw new Error('GitHub listed the review but could not read it. Try again.');
  return null;
}

export async function updatePendingReview(ref: PrRef, id: number, body: string): Promise<void> {
  await ghJson(['api', '--method', 'PUT', `repos/${ref.repo}/pulls/${ref.number}/reviews/${id}`, '--input', '-'],
    { host: ref.host, input: JSON.stringify({ body }) });
}

export async function editPendingComment(ref: PrRef, id: number, body: string): Promise<void> {
  await ghJson(['api', '--method', 'PATCH', `repos/${ref.repo}/pulls/comments/${id}`, '--input', '-'],
    { host: ref.host, input: JSON.stringify({ body }) });
}

export async function addPendingComment(ref: PrRef, nodeId: string, comment: { path: string; line: number; startLine?: number | null; body: string }): Promise<number> {
  const result = await ghJson<{ data?: { addPullRequestReviewThread?: { thread: { comments: { nodes: { databaseId: number }[] } } } }; errors?: { message: string }[] }>(
    ['api', 'graphql', '--input', '-'], { host: ref.host, input: JSON.stringify({
      query: 'mutation($input:AddPullRequestReviewThreadInput!){addPullRequestReviewThread(input:$input){thread{comments(first:1){nodes{databaseId}}}}}',
      variables: { input: {
        pullRequestReviewId: nodeId, path: comment.path, line: comment.line, side: 'RIGHT', body: comment.body,
        ...(comment.startLine && comment.startLine < comment.line ? { startLine: comment.startLine, startSide: 'RIGHT' } : {}),
      } },
    }) });
  const id = result.data?.addPullRequestReviewThread?.thread.comments.nodes[0]?.databaseId;
  if (result.errors?.length || !id) throw new Error(result.errors?.map((error) => error.message).join('; ') || 'GitHub did not return the pending comment.');
  return id;
}

/** A reply to an existing thread, kept in the pending review until it is submitted. */
export async function addPendingReply(ref: PrRef, nodeId: string, inReplyTo: string, body: string): Promise<number> {
  const result = await ghJson<{ data?: { addPullRequestReviewComment?: { comment: { databaseId: number } } }; errors?: { message: string }[] }>(
    ['api', 'graphql', '--input', '-'], { host: ref.host, input: JSON.stringify({
      query: 'mutation($input:AddPullRequestReviewCommentInput!){addPullRequestReviewComment(input:$input){comment{databaseId}}}',
      variables: { input: { pullRequestReviewId: nodeId, inReplyTo, body } },
    }) });
  const id = result.data?.addPullRequestReviewComment?.comment.databaseId;
  if (result.errors?.length || !id) throw new Error(result.errors?.map((error) => error.message).join('; ') || 'GitHub did not return the pending reply.');
  return id;
}

export async function removePendingComment(ref: PrRef, id: number): Promise<void> {
  const result = await gh(['api', '--method', 'DELETE', `repos/${ref.repo}/pulls/comments/${id}`], { host: ref.host });
  if (result.code !== 0) throw new Error(result.stderr.trim() || 'Could not remove the pending comment');
}

export async function submitPendingReview(ref: PrRef, id: number, event: ReviewSubmission['event'], body: string): Promise<{ id: number; html_url: string }> {
  return ghJson(['api', '--method', 'POST', `repos/${ref.repo}/pulls/${ref.number}/reviews/${id}/events`, '--input', '-'],
    { host: ref.host, input: JSON.stringify({ event, body }) });
}

export async function prReviewComments({ host, repo, number }: { host: string; repo: string; number: number }): Promise<GhReviewComment[]> {
  return ghJson<GhReviewComment[]>([
    'api', `repos/${repo}/pulls/${number}/comments`, '--paginate',
  ], { host });
}

/** The inline comments of one submitted review, to link each posted comment to GitHub. */
export async function reviewInlineComments({ host, repo, number, reviewId }: {
  host: string; repo: string; number: number; reviewId: number;
}): Promise<GhReviewComment[]> {
  return ghJson<GhReviewComment[]>([
    'api', `repos/${repo}/pulls/${number}/reviews/${reviewId}/comments`, '--paginate',
  ], { host });
}

export interface ReviewSubmission {
  event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES';
  body?: string;
  /** The head commit the comments were written against; GitHub rejects the review if it is unknown. */
  commitId?: string | null;
  comments?: { path: string; line: number; startLine?: number | null; body: string }[];
}

export async function submitReview({ host, repo, number, submission }: {
  host: string;
  repo: string;
  number: number;
  submission: ReviewSubmission;
}): Promise<{ id?: number; html_url?: string }> {
  const payload = {
    event: submission.event,
    body: submission.body ?? '',
    ...(submission.commitId ? { commit_id: submission.commitId } : {}),
    comments: (submission.comments ?? []).map((comment) => ({
      path: comment.path,
      line: comment.line,
      side: 'RIGHT',
      ...(comment.startLine && comment.startLine < comment.line ? { start_line: comment.startLine, start_side: 'RIGHT' } : {}),
      body: comment.body,
    })),
  };
  const result = await gh([
    'api', '--method', 'POST', `repos/${repo}/pulls/${number}/reviews`, '--input', '-',
  ], { host, input: JSON.stringify(payload) });
  if (result.code !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || 'could not submit the review');
  const parsed = JSON.parse(result.stdout || '{}');
  return { id: parsed.id, html_url: parsed.html_url };
}

export async function replyToComment({ host, repo, number, commentId, body }: {
  host: string; repo: string; number: number; commentId: number; body: string;
}): Promise<void> {
  const result = await gh([
    'api', '--method', 'POST', `repos/${repo}/pulls/${number}/comments/${commentId}/replies`, '--input', '-',
  ], { host, input: JSON.stringify({ body }) });
  if (result.code !== 0) throw new Error(result.stderr.trim() || 'could not reply to the comment');
}

/** A file changed between two commits, as the compare API returns it. */
export interface GhCompareFile {
  filename: string;
  status?: string;
  previous_filename?: string;
  patch?: string;
}

/** The files that changed between two commits of a repository (what a push did to a pull request). */
export async function compareCommits({ host, repo, base, head }: { host: string; repo: string; base: string; head: string }): Promise<GhCompareFile[]> {
  const result = await ghJson<{ files?: GhCompareFile[] }>(['api', `repos/${repo}/compare/${base}...${head}`], { host });
  return result.files ?? [];
}

/** One inline comment on a pull request, posted on its own (not as part of a review). */
export async function postReviewComment({ host, repo, number, comment }: {
  host: string;
  repo: string;
  number: number;
  comment: { path: string; line: number; startLine?: number | null; body: string; commitId: string };
}): Promise<{ id?: number; html_url?: string }> {
  const payload = {
    body: comment.body,
    commit_id: comment.commitId,
    path: comment.path,
    line: comment.line,
    side: 'RIGHT',
    ...(comment.startLine && comment.startLine < comment.line ? { start_line: comment.startLine, start_side: 'RIGHT' } : {}),
  };
  const result = await gh([
    'api', '--method', 'POST', `repos/${repo}/pulls/${number}/comments`, '--input', '-',
  ], { host, input: JSON.stringify(payload) });
  if (result.code !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || 'could not post the comment');
  const parsed = JSON.parse(result.stdout || '{}');
  return { id: parsed.id, html_url: parsed.html_url };
}

/** The login of the signed-in user on a host, to tell their own review threads apart. */
export async function viewerLogin({ host }: { host: string }): Promise<string | null> {
  const result = await gh(['api', 'user', '--jq', '.login'], { host, timeoutMs: 20_000 });
  return result.code === 0 ? result.stdout.trim() || null : null;
}

const userNameCache = new Map<string, string | null>();
const userNamePending = new Map<string, Promise<string | null>>();

/**
 * The display name of a GitHub user, or null when the profile has none.
 * Cached per host and login: a login can be an internal code (GitHub Enterprise), the name is what people know.
 */
export async function userName({ host, login }: { host: string; login: string }): Promise<string | null> {
  const key = `${host.toLowerCase()}\n${login.toLowerCase()}`;
  if (userNameCache.has(key)) return userNameCache.get(key) ?? null;
  const pending = userNamePending.get(key);
  if (pending) return pending;
  const request = (async () => {
    const result = await gh(['api', `users/${encodeURIComponent(login)}`, '--jq', '.name // empty'], { host, timeoutMs: 20_000 });
    if (result.code !== 0) throw new Error(result.stderr.trim() || 'Could not look up the GitHub user.');
    const name = result.stdout.trim() || null;
    userNameCache.set(key, name);
    return name;
  })();
  userNamePending.set(key, request);
  try {
    return await request;
  } finally {
    userNamePending.delete(key);
  }
}

/** A read-only REST call through `gh api` (short timeout: callers use it for optional, background data). */
export async function ghApiJson<T>(host: string, path: string): Promise<T> {
  const result = await gh(['api', path], { host, timeoutMs: 20_000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || 'gh failed');
  try {
    return JSON.parse(result.stdout) as T;
  } catch {
    throw new Error('gh returned invalid JSON');
  }
}

/** One GraphQL request through `gh api graphql`; the query and variables go in on stdin. */
export async function ghGraphql<T>({ host, query, variables }: { host: string; query: string; variables: Record<string, unknown> }): Promise<T> {
  const result = await ghJson<{ data?: T; errors?: { message?: string }[] }>(
    ['api', 'graphql', '--input', '-'],
    { host, input: JSON.stringify({ query, variables }) },
  );
  if (result.errors?.length) throw new Error(result.errors.map((error) => error.message ?? 'GraphQL error').join('; '));
  if (!result.data) throw new Error('GitHub returned no data');
  return result.data;
}

export async function resolveReviewThread({ host, threadId }: { host: string; threadId: string }): Promise<void> {
  const data = await ghGraphql<{ resolveReviewThread?: { thread?: { isResolved?: boolean } } }>({
    host,
    query: 'mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { isResolved } } }',
    variables: { id: threadId },
  });
  if (data.resolveReviewThread?.thread?.isResolved !== true) throw new Error('GitHub did not resolve the thread');
}

/** A conversation comment on the pull request (the reply to a general comment). */
export async function postIssueComment({ host, repo, number, body }: { host: string; repo: string; number: number; body: string }): Promise<{ html_url?: string }> {
  const result = await gh([
    'api', '--method', 'POST', `repos/${repo}/issues/${number}/comments`, '--input', '-',
  ], { host, input: JSON.stringify({ body }) });
  if (result.code !== 0) throw new Error(result.stderr.trim() || 'could not post the comment');
  try {
    return { html_url: (JSON.parse(result.stdout || '{}') as { html_url?: string }).html_url };
  } catch {
    return {};
  }
}

/** One open pull request found by a Jira key search on a host. */
export interface JiraPrHit {
  host: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  draft: boolean;
}

interface GhSearchIssue {
  number?: number;
  title?: string;
  html_url?: string;
  state?: string;
  draft?: boolean;
  repository_url?: string;
  pull_request?: { html_url?: string; merged_at?: string | null } | null;
}

/** Namespaces teams commonly put before a Jira key in a branch name; GitHub's `head:` qualifier only matches a prefix. */
const JIRA_BRANCH_PREFIXES = ['', 'feature/', 'bugfix/', 'fix/'];

const pullFromHtmlUrl = (value: string): { repo: string; number: number } | null => {
  const match = /^https?:\/\/[^/]+\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#]|$)/i.exec(value.trim());
  return match ? { repo: `${match[1]}/${match[2]}`, number: Number(match[3]) } : null;
};

const pullFromRepositoryUrl = (value: string, number: unknown): { repo: string; number: number } | null => {
  const match = /\/repos\/([\w.-]+)\/([\w.-]+?)\/?$/.exec(value.trim());
  const parsed = Number(number);
  return match && Number.isSafeInteger(parsed) && parsed > 0 ? { repo: `${match[1]}/${match[2]}`, number: parsed } : null;
};

/**
 * The open pull requests (ready or draft, never merged or closed) of one GitHub issue-search answer, with the
 * repository read from the address so the same mapper works on github.com and GitHub Enterprise.
 */
export function toJiraPrHits(host: string, payload: { items?: GhSearchIssue[] }): JiraPrHit[] {
  const hits: JiraPrHit[] = [];
  for (const item of payload.items ?? []) {
    if (!item?.pull_request) continue;
    if ((item.state ?? '').toLowerCase() !== 'open') continue;
    if (item.pull_request.merged_at) continue;
    const ref = pullFromHtmlUrl(item.html_url ?? item.pull_request.html_url ?? '')
      ?? pullFromRepositoryUrl(item.repository_url ?? '', item.number);
    if (!ref || !Number.isSafeInteger(ref.number) || ref.number < 1) continue;
    hits.push({
      host,
      repo: ref.repo,
      number: ref.number,
      title: item.title ?? '',
      url: item.html_url ?? `https://${host}/${ref.repo}/pull/${ref.number}`,
      draft: item.draft === true,
    });
  }
  return hits;
}

/**
 * The open pull requests (drafts included, merged and closed left out) mentioning a Jira key on one host, across
 * every repository the signed-in account can read. Titles and bodies are searched as text; head branches are
 * searched with GitHub's `head:` qualifier, which matches a branch prefix, so each common namespace is asked too.
 * Throws the gh error when a search fails.
 */
export async function searchPullRequestsByKey({ host, key }: { host: string; key: string }): Promise<JiraPrHit[]> {
  if (!/^[A-Z][A-Z0-9]+-\d+$/i.test(key)) throw new Error('Give a Jira issue key like PROJ-12.');
  const queries = [
    `${key} type:pr is:open in:title,body`,
    ...JIRA_BRANCH_PREFIXES.map((prefix) => `type:pr is:open head:${prefix}${key}`),
  ];
  const payloads = await Promise.all(queries.map((q) => ghJson<{ items?: GhSearchIssue[] }>([
    'api', '-X', 'GET', 'search/issues', '-f', `q=${q}`, '-f', 'per_page=100', ...hostnameArgs(host),
  ], { host })));
  const seen = new Set<string>();
  const hits: JiraPrHit[] = [];
  for (const payload of payloads) {
    for (const hit of toJiraPrHits(host, payload)) {
      const id = `${hit.host}/${hit.repo}#${hit.number}`.toLowerCase();
      if (seen.has(id)) continue;
      seen.add(id);
      hits.push(hit);
    }
  }
  return hits.sort((a, b) => a.repo.localeCompare(b.repo) || a.number - b.number);
}

/** The text of one file at a commit, read through the API so no checkout is needed. */
export async function fileAtCommit({ host, repo, path, sha }: { host: string; repo: string; path: string; sha: string }): Promise<string> {
  const result = await gh(['api', '-H', 'Accept: application/vnd.github.raw', `repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(sha)}`],
    { host, timeoutMs: 30_000 });
  if (result.code !== 0) throw new Error(result.stderr.trim() || 'Could not read the file on GitHub.');
  return result.stdout;
}

/**
 * The text of many files at one commit, a few dozen per GraphQL request, so working out a reading order costs a
 * handful of round trips rather than one per file. A file that is binary, too large, missing, or in a batch that
 * failed is left out; the caller treats it as unreadable.
 */
export async function filesAtCommit({ host, repo, sha, paths, maxBytes = 1_000_000 }: { host: string; repo: string; sha: string; paths: readonly string[]; maxBytes?: number }): Promise<Map<string, string>> {
  const [owner, name] = repo.split('/');
  const found = new Map<string, string>();
  const batches: string[][] = [];
  for (let at = 0; at < paths.length; at += 40) batches.push(paths.slice(at, at + 40));
  type Blob = { text?: string | null; isBinary?: boolean; byteSize?: number } | null;
  const read = async (batch: string[]) => {
    const fields = batch.map((_, index) => `f${index}: object(expression: $e${index}) { ... on Blob { text isBinary byteSize } }`).join(' ');
    const query = `query(${['$owner: String!', '$name: String!', ...batch.map((_, index) => `$e${index}: String!`)].join(', ')}) { repository(owner: $owner, name: $name) { ${fields} } }`;
    const variables: Record<string, unknown> = { owner, name };
    batch.forEach((file, index) => { variables[`e${index}`] = `${sha}:${file}`; });
    try {
      const data = await ghGraphql<{ repository?: Record<string, Blob> }>({ host, query, variables });
      batch.forEach((file, index) => {
        const blob = data.repository?.[`f${index}`];
        if (blob && typeof blob.text === 'string' && !blob.isBinary && (blob.byteSize ?? 0) <= maxBytes) found.set(file, blob.text);
      });
    } catch {
      // A batch GitHub refused only leaves its files unread.
    }
  };
  for (let at = 0; at < batches.length; at += 4) await Promise.all(batches.slice(at, at + 4).map(read));
  return found;
}

export function parsePrReference(input: string): { host: string; repo: string; number: number } | null {
  const text = String(input ?? '').trim();
  const url = /^https?:\/\/([^/]+)\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/i.exec(text);
  if (url) return { host: url[1]!, repo: url[2]!, number: Number(url[3]) };
  const short = /^([\w.-]+):([\w.-]+\/[\w.-]+)#(\d+)$/.exec(text);
  if (short) return { host: short[1]!, repo: short[2]!, number: Number(short[3]) };
  return null;
}
