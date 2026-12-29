import type { ChangePrCommentsEntry, LocalEnvLink, LocalEnvService, PullRequest, TargetRepo } from '@howlness/protocol';

/**
 * The Code row lists everything per repo: a repo's environment services (local
 * and feature), the links that start from them and its pull request's open
 * comments. These pure helpers decide what belongs where.
 */

const clean = (value: string | null | undefined) => String(value ?? '').toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '').replace(/\.git$/, '');
const last = (value: string | null | undefined) => clean(value).split('/').pop() ?? '';

type RepoLabel = Pick<TargetRepo, 'name' | 'repo' | 'self'>;

export const repoBaseName = (name: string): string => name.split(/[\\/]/).filter(Boolean).pop() ?? name;
const baseNameOf = (target: RepoLabel): string => repoBaseName(target.repo ?? target.name);

/** Drop only the hyphen-separated prefix shared by the code repos. */
export function shortRepoNames(targets: RepoLabel[]): Map<string, string> {
  const names = targets.filter((target) => !target.self).map(baseNameOf);
  const words = names.map((name) => name.split('-'));
  let shared = 0;
  if (words.length > 1) {
    while (words.every((parts) => parts.length > shared + 1 && parts[shared] === words[0]![shared])) shared += 1;
  }
  return new Map(names.map((name, index) => [name, words[index]!.slice(shared).join('-')]));
}

export function codeRepoName(target: RepoLabel, names: ReadonlyMap<string, string>): string {
  if (target.self) return 'this folder';
  const name = baseNameOf(target);
  return names.get(name) ?? name;
}

/**
 * `ORG/repo` and `host/ORG/repo` read as `repo`: the owner only eats the row's width. A URL, an absolute path or
 * any other slashed token stays as written.
 */
export function stripRepoOwner(token: string): string {
  const parts = token.split('/');
  const plain = parts.every((part) => /^[\w.-]+$/.test(part));
  if (!plain || parts.length < 2 || parts.length > 3 || (parts.length === 3 && !parts[0]!.includes('.'))) return token;
  return parts[parts.length - 1]!;
}

/** A subject with the owner dropped from every repo token. */
export const stripSubjectOwners = (subject: string): string => subject.replace(/[^\s,→·]+/g, stripRepoOwner);

/** Shorten a known repo prefix, preserving the deployment suffix and unknown names. */
export function shortEnvName(rawName: string, names: ReadonlyMap<string, string>): string {
  const name = stripRepoOwner(rawName);
  let matched = '';
  let shortened = name;
  for (const [repo, short] of names) {
    if (repo.length > matched.length && (name === repo || name.startsWith(`${repo}-`))) {
      matched = repo;
      shortened = short + name.slice(repo.length);
    }
  }
  return shortened;
}

/**
 * Shorten the repo/service names in a session subject the way the OpenSpec views name them: a link subject
 * ("widget-planning-ui → widget-aggregator"), comma-separated link jobs, and a runbook subject ("Local env · widget-planning-ui").
 * Only the name tokens change; every separator and unknown name stays as written.
 */
export function shortSubject(subject: string, names: ReadonlyMap<string, string>): string {
  if (!subject) return subject;
  return subject.replace(/[^\s,→·]+/g, (token) => shortEnvName(token, names));
}

/**
 * A subject as the rail's one-line row says it: a Local Env run is the ordinary case, so only its repo is named
 * (`Local Env · frontend` reads `frontend`); any other environment stays in front of the repo. The row's tooltip and
 * accessible name keep the whole subject.
 */
export const rowSubject = (subject: string): string => stripSubjectOwners(subject).replace(/^local env\s*·\s*(?=\S)/i, '');

/** A session's label with its OpenSpec subject shortened, leaving the stored subject (used to match runs) untouched. */
export function shortSessionTitle(
  session: { title: string; openspec?: { subject?: string | null; change?: string | null; stage?: string | null } | null },
  names: ReadonlyMap<string, string> | null | undefined,
): string {
  const subject = session.openspec?.subject;
  if (!subject) return session.title;
  const short = shortSubject(subject, names ?? new Map());
  return short === subject ? session.title : session.title.replace(subject, short);
}

/** The engine's rule (localenv.ts `sameRepo`): "owner/name", "host/owner/name", "name" or a path name the same repo. */
export function sameRepo(declared: string | null | undefined, repo: string | null | undefined): boolean {
  const a = clean(declared);
  const b = String(repo ?? '').toLowerCase();
  return !!a && !!b && (a === b || b.endsWith(`/${a}`) || a.endsWith(`/${b}`) || a.endsWith(`/${b.split('/').pop()}`));
}

/**
 * The repo a service belongs to: the one its `repo` names, else the one its
 * name starts with (`widget-aggregator-ft-127965` → `widget-aggregator`,
 * the longest such name wins). Null when none does.
 */
export function repoOfService(service: Pick<LocalEnvService, 'name' | 'repo'>, targets: TargetRepo[]): TargetRepo | null {
  if (service.repo) {
    const named = targets.find((target) => sameRepo(service.repo, target.repo ?? target.name) || sameRepo(service.repo, target.name));
    if (named) return named;
  }
  const name = service.name.toLowerCase();
  let best: TargetRepo | null = null;
  let bestLength = 0;
  for (const target of targets) {
    for (const candidate of new Set([last(target.repo), last(target.name)])) {
      if (!candidate || candidate.length <= bestLength) continue;
      if (name === candidate || name.startsWith(`${candidate}-`)) {
        best = target;
        bestLength = candidate.length;
      }
    }
  }
  return best;
}

export interface EnvGroup {
  services: LocalEnvService[];
  links: LocalEnvLink[];
}

export interface EnvGroups {
  /** Per target repo name. */
  byRepo: Map<string, EnvGroup>;
  /** What matches no repo. */
  other: EnvGroup;
}

/** Services under their repo; a link goes with the service it starts from (else the repo it names). */
export function groupEnv(targets: TargetRepo[], services: LocalEnvService[], links: LocalEnvLink[]): EnvGroups {
  const byRepo = new Map<string, EnvGroup>();
  const other: EnvGroup = { services: [], links: [] };
  const groupOf = (target: TargetRepo | null): EnvGroup => {
    if (!target) return other;
    let group = byRepo.get(target.name);
    if (!group) byRepo.set(target.name, (group = { services: [], links: [] }));
    return group;
  };
  const home = new Map<string, TargetRepo | null>();
  for (const service of services) {
    const target = repoOfService(service, targets);
    home.set(service.name.toLowerCase(), target);
    groupOf(target).services.push(service);
  }
  for (const link of links) {
    const from = link.from.toLowerCase();
    let target = home.has(from) ? home.get(from)! : null;
    if (!target && !home.has(from)) target = repoOfService({ name: link.from, repo: link.repo }, targets);
    groupOf(target).links.push(link);
  }
  return { byRepo, other };
}

/** The PR-comments entry of a repo: the store's for the store itself, else by the target's name. */
export function prEntryOf(target: TargetRepo, entries: ChangePrCommentsEntry[]): ChangePrCommentsEntry | null {
  return entries.find((entry) => (target.self ? entry.store : !entry.store && entry.name === target.name)) ?? null;
}

export interface PrAttention {
  /** Review comments not handled on GitHub yet. */
  open: number;
  /** Threads still not resolved on GitHub, answered or not. */
  unresolved: number;
  failing: number;
  changesRequested: boolean;
  /** Merging it would conflict with its base: the one thing that blocks a merge whatever the reviews say. */
  conflicting: boolean;
}

/** What a repo's pull request asks of the user; null when nothing (then no line is shown). */
export function prAttention(pr: PullRequest | null, entry: ChangePrCommentsEntry | null): PrAttention | null {
  const source = pr ?? entry?.pr ?? null;
  const state = source?.state.toLowerCase();
  if (state === 'merged' || state === 'closed') return null;
  const open = entry?.comments ? entry.open : 0;
  const unresolved = entry?.comments?.items.filter((item) => item.kind === 'thread' && !item.resolved).length ?? 0;
  const failing = source?.checks?.failing ?? 0;
  const changesRequested = source?.review === 'changes_requested';
  const conflicting = source?.conflict === true;
  return open > 0 || unresolved > 0 || failing > 0 || changesRequested || conflicting
    ? { open, unresolved, failing, changesRequested, conflicting }
    : null;
}
