import type { DiffFile, PullRequest } from '@howlness/protocol';
import { exec } from './exec.js';

export interface GhPr {
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  state: string;
  headRefName?: string;
  baseRefName?: string;
  headRefOid?: string;
  body?: string;
  additions?: number;
  deletions?: number;
  files?: { path: string; additions: number; deletions: number }[];
  statusCheckRollup?: { conclusion?: string; state?: string }[];
  reviews?: { state: string }[];
  reviewThreads?: { isResolved: boolean }[];
  comments?: { totalCount?: number }[];
}

const envFor = (host: string) => (host ? { GH_HOST: host } : {});

async function gh(args: string[], { host = '', input, timeoutMs = 60_000 }: { host?: string; input?: string; timeoutMs?: number } = {}) {
  return exec('gh', args, { env: envFor(host), input, timeoutMs });
}

async function ghJson<T>(args: string[], options: { host?: string; input?: string } = {}): Promise<T> {
  const result = await gh(args, options);
  if (result.code !== 0) throw new Error(result.stderr.trim() || result.stdout.trim() || 'gh failed');
  try {
    return JSON.parse(result.stdout) as T;
  } catch {
    throw new Error(`gh returned invalid JSON: ${result.stdout.slice(0, 200)}`);
  }
}

export async function listHosts(): Promise<string[]> {
  const result = await gh(['auth', 'status']);
  const text = `${result.stdout}\n${result.stderr}`;
  const hosts = new Set<string>();
  for (const match of text.matchAll(/Logged in to (\S+) account/g)) hosts.add(match[1]!);
  for (const match of text.matchAll(/account (\S+) \(/g)) hosts.add(match[1]!);
  return [...hosts];
}

export async function ghAvailable(): Promise<boolean> {
  const result = await exec('gh', ['--version'], { timeoutMs: 10_000 });
  return result.code === 0;
}

export async function prForBranch({ host, repo, branch }: { host: string; repo: string; branch: string }): Promise<PullRequest | null> {
  const result = await gh([
    'pr', 'list',
    '--repo', `${host}/${repo}`,
    '--head', branch,
    '--state', 'all',
    '--limit', '1',
    '--json', 'number,title,url,isDraft,state,headRefName,baseRefName,statusCheckRollup,reviews',
  ], { host });
  if (result.code !== 0) return null;
  let list: GhPr[] = [];
  try {
    list = JSON.parse(result.stdout) as GhPr[];
  } catch {
    return null;
  }
  const pr = list[0];
  return pr ? toPullRequest(pr) : null;
}

export function toPullRequest(pr: GhPr): PullRequest {
  const checks = (pr.statusCheckRollup ?? []).reduce((acc, check) => {
    const state = (check.conclusion ?? check.state ?? '').toLowerCase();
    if (['success', 'neutral', 'skipped'].includes(state)) acc.passing += 1;
    else if (['failure', 'timed_out', 'cancelled', 'action_required'].includes(state)) acc.failing += 1;
    else acc.pending += 1;
    return acc;
  }, { passing: 0, failing: 0, pending: 0 });
  const reviewStates = (pr.reviews ?? []).map((r) => r.state.toUpperCase());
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
    checks,
    review,
  };
}

export async function prView({ host, repo, number }: { host: string; repo: string; number: number }): Promise<GhPr> {
  return ghJson<GhPr>([
    'pr', 'view', String(number),
    '--repo', `${host}/${repo}`,
    '--json', 'number,title,url,isDraft,state,headRefName,baseRefName,headRefOid,body,additions,deletions,files,statusCheckRollup,reviews,comments',
  ], { host });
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

export interface GhReviewComment {
  id: number;
  path: string;
  line?: number | null;
  body: string;
  user?: { login?: string };
  createdAt: string;
  in_reply_to_id?: number;
  url?: string;
}

export async function prReviewComments({ host, repo, number }: { host: string; repo: string; number: number }): Promise<GhReviewComment[]> {
  return ghJson<GhReviewComment[]>([
    'api', `repos/${repo}/pulls/${number}/comments`, '--paginate',
  ], { host });
}

export interface ReviewSubmission {
  event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES';
  body?: string;
  comments?: { path: string; line: number; body: string }[];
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
    comments: (submission.comments ?? []).map((comment) => ({
      path: comment.path,
      line: comment.line,
      side: 'RIGHT',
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

export function parsePrReference(input: string): { host: string; repo: string; number: number } | null {
  const text = String(input ?? '').trim();
  const url = /^https?:\/\/([^/]+)\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/i.exec(text);
  if (url) return { host: url[1]!, repo: url[2]!, number: Number(url[3]) };
  const short = /^([\w.-]+):([\w.-]+\/[\w.-]+)#(\d+)$/.exec(text);
  if (short) return { host: short[1]!, repo: short[2]!, number: Number(short[3]) };
  return null;
}
