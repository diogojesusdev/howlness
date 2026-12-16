import fs from 'node:fs';
import path from 'node:path';
import type { ChangeRepos, PullRequest, RelatedPr, RelatedPrCandidate, RelatedPrCandidates, RelatedPrReason } from '@howlness/protocol';
import { relatedPrKey } from './related-prs.js';

/** Files of a change that may name a pull request it depends on. */
const ARTIFACTS = ['proposal', 'design', 'tasks', 'clarify'] as const;
const MAX_FILE_BYTES = 200_000;
const MAX_REPOS = 8;
const MAX_CANDIDATES = 10;
const READ_TIMEOUT_MS = 15_000;
/** Words that look like a Jira key ("ISO-8601") in a proposal but are not one. */
const NOT_KEYS = new Set(['ISO', 'RFC', 'UTF', 'SHA', 'HTTP', 'TLS', 'SSL', 'CVE', 'AES', 'RSA', 'IEEE', 'ECMA', 'MD']);
/** Strongest first: the order the reasons rank the list in. */
const RANK: Record<RelatedPrReason['kind'], number> = { branch: 4, key: 3, mention: 2, own: 1 };

export interface Mention { host: string | null; repo: string; number: number; file: string }

/** Jira-style keys of a change: from its name and branch, else the first few in its clarify.md and proposal. Upper case. */
export function changeKeys(input: { name: string; branch: string; proposal?: string | null }): string[] {
  const keys = new Set<string>();
  const add = (key: string) => {
    const project = key.split('-')[0]!.toUpperCase();
    if (!NOT_KEYS.has(project)) keys.add(key.toUpperCase());
  };
  for (const text of [input.name, input.branch]) {
    for (const match of text.matchAll(/(?<![a-z0-9])([a-z][a-z0-9]{1,9}-\d{2,})(?![a-z0-9])/gi)) add(match[1]!);
  }
  if (!keys.size && input.proposal) {
    let found = 0;
    for (const match of input.proposal.matchAll(/(?<![A-Za-z0-9])([A-Z][A-Z0-9]{1,9}-\d{2,})(?![A-Za-z0-9])/g)) {
      if (found >= 3) break;
      const before = keys.size;
      add(match[1]!);
      if (keys.size > before) found += 1;
    }
  }
  return [...keys];
}

/** Pull requests named in a text: a PR URL, or `owner/repo#12` (its host is then unknown). */
export function mentionsIn(text: string, file: string): Mention[] {
  const found = new Map<string, Mention>();
  for (const match of text.matchAll(/https?:\/\/([^/\s)>\]"']+)\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/gi)) {
    const mention = { host: match[1]!.toLowerCase(), repo: `${match[2]}/${match[3]}`, number: Number(match[4]), file };
    found.set(`${mention.host}/${mention.repo.toLowerCase()}#${mention.number}`, mention);
  }
  for (const match of text.matchAll(/(?<![\w./-])([\w.-]+\/[\w.-]+)#(\d+)\b/g)) {
    const mention = { host: null, repo: match[1]!, number: Number(match[2]), file };
    found.set(`?/${mention.repo.toLowerCase()}#${mention.number}`, mention);
  }
  return [...found.values()];
}

/** What the signals need of a change: its branch and keys, its own repos, and what its files mention. */
export interface CandidateContext {
  branch: string;
  keys: string[];
  /** Repos of the change (and the store) with the branch each is on now. */
  own: Array<{ host: string; repo: string; current: string | null }>;
  /** The change's own pull requests (shown in Code, never a "related" one). */
  ownPrs: Set<string>;
  mentions: Mention[];
}

const hasKey = (head: string, key: string) => new RegExp(`(?<![A-Za-z0-9])${key.replace('-', '[-_ ]?')}(?!\\d)`, 'i').test(head);
const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Why one open PR of `host/repo` looks related to the change; empty when nothing says so. Best reason first. */
export function reasonsFor(pr: { number: number; headRef?: string | null }, host: string, repo: string, context: CandidateContext): RelatedPrReason[] {
  if (context.ownPrs.has(relatedPrKey({ host, repo, number: pr.number }))) return [];
  const reasons: RelatedPrReason[] = [];
  const head = pr.headRef ?? '';
  if (head && head === context.branch) reasons.push({ kind: 'branch', label: 'same branch' });
  const key = head ? context.keys.find((candidate) => hasKey(head, candidate)) : undefined;
  if (key) reasons.push({ kind: 'key', label: `${key} in branch` });
  const mention = context.mentions.find((item) => item.number === pr.number && sameRepo(item.repo, repo) && (!item.host || sameRepo(item.host, host)));
  if (mention) reasons.push({ kind: 'mention', label: `mentioned in ${mention.file}` });
  const own = context.own.find((item) => sameRepo(item.host, host) && sameRepo(item.repo, repo));
  if (own && head && own.current && head === own.current && head !== context.branch) reasons.push({ kind: 'own', label: 'branch of an own repo' });
  return reasons.sort((a, b) => RANK[b.kind] - RANK[a.kind]);
}

const readArtifact = (dir: string, name: string): string | null => {
  try {
    const file = path.join(dir, `${name}.md`);
    if (fs.statSync(file).size > MAX_FILE_BYTES) return null;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

/** Reads the change's signals: its repos (with their own PRs), its keys and what its files mention. */
export function candidateContext(input: { name: string; dir: string; repos: ChangeRepos }): CandidateContext {
  const { repos } = input;
  const texts = ARTIFACTS.map((name) => ({ name, text: readArtifact(input.dir, name) }));
  const own: CandidateContext['own'] = [];
  const ownPrs = new Set<string>();
  const entries: Array<{ host: string | null; repo: string | null; current: string | null; pr: PullRequest | null }> = [
    repos.store, ...repos.repos,
  ];
  for (const entry of entries) {
    if (!entry.host || !entry.repo) continue;
    own.push({ host: entry.host, repo: entry.repo, current: entry.current });
    if (entry.pr) ownPrs.add(relatedPrKey({ host: entry.host, repo: entry.repo, number: entry.pr.number }));
  }
  return {
    branch: repos.branch,
    keys: changeKeys({ name: input.name, branch: repos.branch, proposal: ['clarify', 'proposal'].map((name) => texts.find((item) => item.name === name)?.text ?? '').join('\n') }),
    own,
    ownPrs,
    mentions: texts.flatMap((item) => (item.text ? mentionsIn(item.text, item.name) : [])),
  };
}

export interface CandidateSources {
  openPrs: (host: string, repo: string) => Promise<PullRequest[]>;
}

const within = <T>(promise: Promise<T>): Promise<T> => new Promise<T>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('took too long')), READ_TIMEOUT_MS);
  timer.unref?.();
  promise.then(resolve, reject).finally(() => clearTimeout(timer));
});

/** The repos worth listing: the change's own, those its files mention and those of tracked PRs (a short `owner/repo#N` is tried on every known host). */
export function candidateRepos(context: CandidateContext, tracked: RelatedPr[]): Array<{ host: string; repo: string }> {
  const repos = new Map<string, { host: string; repo: string }>();
  const add = (host: string, repo: string) => repos.set(`${host.toLowerCase()}/${repo.toLowerCase()}`, { host, repo });
  for (const item of context.own) add(item.host, item.repo);
  for (const item of tracked) add(item.host, item.repo);
  const hosts = [...new Set([...context.own, ...tracked].map((item) => item.host.toLowerCase()))];
  for (const mention of context.mentions) {
    if (mention.host) add(mention.host, mention.repo);
    else {
      const known = context.own.find((item) => sameRepo(item.repo, mention.repo));
      for (const host of known ? [known.host] : hosts) add(host, mention.repo);
    }
  }
  return [...repos.values()].slice(0, MAX_REPOS);
}

/** Open pull requests that look related to the change, best first. A repo that cannot be read leaves a note, never an error. */
export async function findCandidates(change: string, context: CandidateContext, tracked: RelatedPr[], sources: CandidateSources): Promise<RelatedPrCandidates> {
  const failed: string[] = [];
  const lists = await Promise.all(candidateRepos(context, tracked).map(async ({ host, repo }) => {
    try {
      return { host, repo, prs: await within(sources.openPrs(host, repo)) };
    } catch {
      failed.push(repo);
      return { host, repo, prs: [] as PullRequest[] };
    }
  }));
  const taken = new Set(tracked.map(relatedPrKey));
  const candidates: RelatedPrCandidate[] = [];
  for (const { host, repo, prs } of lists) {
    for (const pr of prs) {
      if (pr.state && pr.state.toUpperCase() !== 'OPEN') continue;
      if (taken.has(relatedPrKey({ host, repo, number: pr.number }))) continue;
      const reasons = reasonsFor({ number: pr.number, headRef: pr.headRef }, host, repo, context);
      if (reasons.length) candidates.push({ host, repo, number: pr.number, title: pr.title, url: pr.url, draft: pr.draft, headRef: pr.headRef ?? null, reasons });
    }
  }
  candidates.sort((a, b) => RANK[b.reasons[0]!.kind] - RANK[a.reasons[0]!.kind] || b.number - a.number);
  return { change, candidates: candidates.slice(0, MAX_CANDIDATES), note: failed.length ? `Could not read ${[...new Set(failed)].join(', ')}.` : null };
}
