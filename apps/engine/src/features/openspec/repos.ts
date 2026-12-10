import fs from 'node:fs';
import path from 'node:path';
import type { ChangeRepos, PrepareReposResult, PullRequest, Scope, TargetRepo } from '@howlness/protocol';
import { exec } from '../../exec.js';
import { detectDefaultBranch, remoteRepo } from '../../git.js';

/**
 * The code repos a change targets (Phase 4.1), ported from MAI Workstation's
 * `pbiSetup.js` / `pbiRepos.js` and made folder-centric:
 *
 * - **Which repos:** the "Affected repos" section of proposal.md (then
 *   design.md and clarify.md), else clarify.md's `Affected repos:` line, else
 *   ROUTING.md for the change's capabilities, else the one repo of REPOS.md.
 *   Nothing named (no proposal yet, or a single-repo project) means the store
 *   itself: openspec/ lives in the code repo and there is nothing to set up.
 * - **Which branch:** the one clarify.md records, else `feat/<change>`.
 * - **Where:** each name maps to a howlness scope (repo or folder) by REPOS.md's
 *   local path, the scope's GitHub repo or its folder name. A change gets its
 *   own worktree of that repo on the branch, `<dataDir>/worktrees/<scope>/openspec-<change>`,
 *   unless a checkout of the repo is already on the branch (then that one is used).
 *
 * Nothing here pushes, commits, stashes or switches the branch of a checkout.
 */

const GIT_ENV = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
const GIT_TIMEOUT_MS = 30_000;
const WORKTREE_TIMEOUT_MS = 120_000;
const FETCH_TIMEOUT_MS = 60_000;
const STORE_TTL_MS = 30_000;
const MAX_TARGETS = 12;

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const samePath = (a: string, b: string) => {
  const norm = (dir: string) => path.resolve(dir).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
};

// ---------- branch ----------

/** A branch name git accepts and we are willing to pass to it. */
export const validBranchName = (name: unknown): name is string => typeof name === 'string' && /^[\w][\w./-]*$/.test(name)
  && !name.includes('..') && !name.includes('//') && !name.endsWith('/') && !name.endsWith('.') && !name.endsWith('.lock') && name.length <= 120;

export const defaultBranchOf = (change: string): string => `feat/${change}`;

/**
 * The working branch clarify.md records (`- Branch: feat/x`, `**Branch:** \`feat/x\``,
 * or a `## Branch` heading with the name below it). Placeholders and invalid
 * names are ignored: the fallback is `feat/<change>`, as the tdd-workflow schema says.
 */
export function readBranch(clarify: string | null | undefined, change: string): { branch: string; source: 'clarify' | 'default' } {
  const text = String(clarify ?? '');
  const inline = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:working\s+|feature\s+)?branch(?:\s+name)?(?:\*\*|__)?\s*[:：]\s*(?:\*\*|__)?\s*`?([^\s`*,;()]+)`?/im.exec(text);
  const candidates: string[] = inline ? [inline[1]!] : [];
  const heading = /^#{1,6}\s*(?:working\s+|feature\s+)?branch\s*#*\s*$/im.exec(text);
  if (heading) {
    const after = text.slice(heading.index + heading[0].length).split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    const name = after ? /^(?:[-*+]\s+)?`?([^\s`*,;()]+)`?/.exec(after)?.[1] : undefined;
    if (name) candidates.push(name);
  }
  const found = candidates.find((name) => validBranchName(name));
  return found ? { branch: found, source: 'clarify' } : { branch: defaultBranchOf(change), source: 'default' };
}

// ---------- which repos ----------

/** Words that stand where a repo name would, but are not one ("- single repo", "- none"). */
const NOISE = new Set(['none', 'n/a', 'na', 'tbd', 'this', 'same', 'single', 'store', 'repo', 'repos', 'repository', 'the', 'all']);
const keep = (token: string | undefined | null): token is string => !!token && !NOISE.has(token.toLowerCase()) && /[a-z0-9]/i.test(token);

/** The leading repo name of a bullet or list item: `host/owner/name`, `owner/name` or a bare name, or a GitHub URL. */
function leadToken(text: string): string | null {
  // A bold label such as "**Primary**:" or "**Also touches:**" is not a repo; the name follows it.
  const rest = text.replace(/^\s*(?:\*\*|__)[^*_`]{1,40}?:?(?:\*\*|__)\s*:?\s*/, '');
  const url = /https?:\/\/([^/\s)]+)\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?=[\s)\]/#`*,;:]|$)/.exec(rest);
  if (url) return `${url[1]}/${url[2]}/${url[3]}`;
  // Paths and branches later in the line (features/package, origin/develop) are not repos.
  const lead = /^[`*_\s[]*([\w.-]+(?:\/[\w.-]+){0,2})[`*_\]]*(?=\s|:|,|$|[-–—(])/.exec(rest);
  return lead ? lead[1]! : null;
}

const pushUnique = (list: string[], token: string | null) => {
  if (keep(token) && !list.some((item) => item.toLowerCase() === token.toLowerCase())) list.push(token);
};

/**
 * The repos named in an "Affected repos" / "Affected Repositories" section, in
 * order and without duplicates (MAI's `parseAffectedRepos`).
 */
export function parseAffectedRepos(markdown: string | null | undefined): string[] {
  const tokens: string[] = [];
  let level = 0;
  for (const line of String(markdown ?? '').split(/\r?\n/)) {
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      if (level && heading[1]!.length <= level) level = 0;
      if (!level && /^(affected|impacted|touched|target)\s+(code\s+)?(repos|repositories)\b/i.test(heading[2]!)) level = heading[1]!.length;
      continue;
    }
    if (!level) continue;
    const bullet = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) pushUnique(tokens, leadToken(bullet[1]!));
  }
  return tokens;
}

/** clarify.md's one-line form: `- Affected repos: api, web (two repos)`. */
export function parseAffectedLine(markdown: string | null | undefined): string[] {
  const match = /^\s*(?:[-*+]\s+)?(?:\*\*|__)?(?:affected|target)\s+(?:code\s+)?(?:repos|repositories)(?:\*\*|__)?\s*[:：](.*)$/im.exec(String(markdown ?? ''));
  if (!match) return [];
  const tokens: string[] = [];
  for (const part of match[1]!.replace(/\([^)]*\)/g, ' ').split(/[,;]|\band\b/)) pushUnique(tokens, leadToken(part.trim()));
  return tokens;
}

/** One repo of REPOS.md: its name, local path (as written) and remote, when given. */
export interface RepoEntry {
  name: string;
  path: string | null;
  remote: string | null;
}

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim().replace(/^`|`$/g, '').replace(/^\*\*|\*\*$/g, '').trim());

/**
 * REPOS.md (and REPOS.local.md): a table with a name column and optional
 * local-path and remote columns, or bullets `- name: ../path`.
 */
export function parseReposMd(markdown: string | null | undefined): RepoEntry[] {
  const entries: RepoEntry[] = [];
  const add = (entry: RepoEntry) => {
    if (!keep(entry.name) || entries.some((item) => item.name.toLowerCase() === entry.name.toLowerCase())) return;
    entries.push(entry);
  };
  const lines = String(markdown ?? '').split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (/^\s*\|/.test(line) && /^\s*\|?\s*:?-{3,}/.test(lines[index + 1] ?? '')) {
      const head = cells(line).map((cell) => cell.toLowerCase());
      const nameAt = head.findIndex((cell) => /\b(name|repo|repository)\b/.test(cell));
      const pathAt = head.findIndex((cell) => /\b(path|local|folder|checkout)\b/.test(cell));
      const remoteAt = head.findIndex((cell) => /\b(remote|url|github|origin|clone)\b/.test(cell));
      index += 2;
      for (; index < lines.length && /^\s*\|/.test(lines[index]!); index += 1) {
        const row = cells(lines[index]!);
        const name = leadToken(row[nameAt >= 0 ? nameAt : 0] ?? '');
        if (!name) continue;
        const local = pathAt >= 0 ? row[pathAt] || null : null;
        const remote = remoteAt >= 0 && remoteAt !== pathAt ? row[remoteAt] || null : null;
        add({ name, path: local && !/^(n\/a|-|none)$/i.test(local) ? local : null, remote });
      }
      index -= 1;
      continue;
    }
    const bullet = /^\s*[-*+]\s+(?:\*\*|`)?([\w.-]+(?:\/[\w.-]+){0,2})(?:\*\*|`)?\s*[:–—-]\s*`?([^`\s]+)`?/.exec(line);
    if (bullet && /[\\/]|^\.\.?$/.test(bullet[2]!)) add({ name: bullet[1]!, path: bullet[2]!, remote: null });
  }
  return entries;
}

/**
 * The repos ROUTING.md routes the change's capabilities to: every line (table
 * row or bullet) that names one of the capabilities, and the known repo names
 * it mentions, primary first as written.
 */
export function routingRepos(markdown: string | null | undefined, capabilities: string[], names: string[]): string[] {
  if (!capabilities.length || !names.length) return [];
  const tokens: string[] = [];
  const words = (text: string) => new Set(text.toLowerCase().split(/[^\w./-]+/).filter(Boolean));
  for (const line of String(markdown ?? '').split(/\r?\n/)) {
    const seen = words(line);
    if (!capabilities.some((capability) => seen.has(capability.toLowerCase()))) continue;
    const positions = names
      .map((name) => ({ name, at: line.toLowerCase().search(new RegExp(`(^|[^\\w.-])${name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w.-])`)) }))
      .filter((item) => item.at >= 0)
      .sort((a, b) => a.at - b.at);
    for (const item of positions) pushUnique(tokens, item.name);
  }
  return tokens;
}

/** `https://host/owner/name(.git)`, `git@host:owner/name(.git)` or `ssh://git@host[:port]/owner/name(.git)`. */
export function parseRemote(url: string | null | undefined): { host: string; repo: string } | null {
  const text = String(url ?? '').trim();
  const match = /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/(?:[^@/]+@)?|[^@/\s]+@)([^/:\s]+)(?::\d+)?[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(text);
  return match ? { host: match[1]!.toLowerCase(), repo: `${match[2]}/${match[3]}` } : null;
}

/** The `origin` URL in a checkout's own `.git/config` (read from disk: no git spawn). */
export function originOf(dir: string): string | null {
  let config = '';
  try {
    const dotGit = path.join(dir, '.git');
    const stat = fs.statSync(dotGit);
    let gitDir = dotGit;
    if (stat.isFile()) {
      // A worktree: `.git` points at <repo>/.git/worktrees/<name>, whose commondir is the repo's .git.
      const pointer = /gitdir:\s*(.+)/.exec(fs.readFileSync(dotGit, 'utf8'))?.[1]?.trim();
      if (!pointer) return null;
      const worktreeDir = path.resolve(dir, pointer);
      const common = fs.existsSync(path.join(worktreeDir, 'commondir')) ? fs.readFileSync(path.join(worktreeDir, 'commondir'), 'utf8').trim() : '..';
      gitDir = path.resolve(worktreeDir, common);
    }
    config = fs.readFileSync(path.join(gitDir, 'config'), 'utf8');
  } catch {
    return null;
  }
  const section = /\[remote\s+"origin"\]([^[]*)/.exec(config)?.[1] ?? '';
  return /^\s*url\s*=\s*(.+?)\s*$/m.exec(section)?.[1] ?? null;
}

// ---------- mapping names to scopes ----------

/** A scope as the matcher sees it: where it lives and which GitHub repo it is. */
export interface KnownRepo {
  scope: Scope;
  host: string | null;
  repo: string | null;
}

export function knownRepoOf(scope: Scope): KnownRepo {
  if (scope.kind === 'repo') return { scope, host: scope.host ?? null, repo: scope.repo ?? null };
  const remote = parseRemote(originOf(scope.path));
  return { scope, host: remote?.host ?? null, repo: remote?.repo ?? null };
}

/**
 * The scopes a name stands for: the folder REPOS.md gives for it first, then
 * the GitHub repo (`host/owner/name`, `owner/name`, or the name part), then a
 * folder's name or label. Several hits mean "not sure": the caller leaves it
 * unmapped rather than guess (MAI's `resolveRepos`).
 */
export function matchScopes(token: string, known: KnownRepo[], localPath: string | null = null): KnownRepo[] {
  if (localPath) {
    const byPath = known.filter((item) => samePath(item.scope.path, localPath));
    if (byPath.length) return byPath;
  }
  const parts = token.toLowerCase().split('/');
  const name = parts[parts.length - 1]!;
  const hits = known.filter((item) => {
    const full = item.host && item.repo ? `${item.host}/${item.repo}`.toLowerCase() : null;
    const repo = item.repo?.toLowerCase() ?? null;
    if (parts.length >= 3) return full === parts.join('/');
    if (parts.length === 2) return repo === parts.join('/');
    if (repo && repo.split('/')[1] === name) return true;
    return item.scope.kind === 'folder' && (path.basename(item.scope.path).toLowerCase() === name || item.scope.label.toLowerCase() === name);
  });
  return [...new Map(hits.map((item) => [item.scope.id, item])).values()];
}

// ---------- git ----------

async function git(dir: string, args: string[], timeoutMs = GIT_TIMEOUT_MS): Promise<{ ok: boolean; out: string; err: string }> {
  const result = await exec('git', args, { cwd: dir, env: GIT_ENV, timeoutMs });
  return { ok: result.code === 0, out: result.stdout.trim(), err: (result.stderr || result.stdout).trim().split('\n').slice(-3).join(' ') };
}

/** The branch a checkout is on (null when detached or not a repo) and how many files are uncommitted. */
export async function checkoutState(dir: string): Promise<{ git: boolean; current: string | null; changed: number }> {
  if (!fs.existsSync(dir)) return { git: false, current: null, changed: 0 };
  const [head, status] = await Promise.all([
    git(dir, ['symbolic-ref', '--short', '-q', 'HEAD']),
    git(dir, ['status', '--porcelain']),
  ]);
  if (!status.ok) return { git: false, current: null, changed: 0 };
  return { git: true, current: head.ok ? head.out : null, changed: status.out ? status.out.split('\n').filter(Boolean).length : 0 };
}

/** The checkout of `repoDir` (itself or one of its worktrees) that has `branch` checked out, or null. */
export async function worktreeWithBranch(repoDir: string, branch: string): Promise<string | null> {
  const { out } = await git(repoDir, ['worktree', 'list', '--porcelain']);
  let current: string | null = null;
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith('worktree ')) current = line.slice('worktree '.length).trim();
    else if (line.trim() === `branch refs/heads/${branch}` && current && fs.existsSync(current)) return path.resolve(current);
  }
  return null;
}

const locks = new Map<string, Promise<unknown>>();
/** Git work on one repo runs one at a time: two worktree adds of a repo must not overlap. */
function locked<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (locks.get(key) ?? Promise.resolve()).catch(() => undefined).then(task);
  locks.set(key, run);
  void run.finally(() => { if (locks.get(key) === run) locks.delete(key); }).catch(() => undefined);
  return run;
}

/**
 * Makes sure `branch` is checked out for the change: the checkout that already
 * has it, or a new worktree at `worktree` (the local branch, else a tracking
 * branch of `origin/<branch>`, else a new branch from the default branch).
 * Idempotent; it never switches the branch of an existing checkout.
 */
export function ensureBranchWorktree(repoDir: string, worktree: string, branch: string): Promise<{ dir: string; action: 'created' | 'checked-out' | 'already'; from: string | null }> {
  if (!validBranchName(branch)) return Promise.reject(fail(`"${branch}" is not a valid branch name`));
  return locked(path.resolve(repoDir).toLowerCase(), async () => {
    if (fs.existsSync(path.join(worktree, '.git'))) {
      const state = await checkoutState(worktree);
      if (state.git && state.current === branch) return { dir: worktree, action: 'already' as const, from: null };
      if (state.git) throw fail(`${worktree} is on ${state.current ?? 'a detached HEAD'}, not ${branch}. Switch it back or remove it.`, 409);
    }
    const elsewhere = await worktreeWithBranch(repoDir, branch);
    if (elsewhere) return { dir: elsewhere, action: 'already' as const, from: null };
    if (fs.existsSync(worktree) && fs.readdirSync(worktree).length) throw fail(`${worktree} exists and is not a checkout of ${branch}. Move it away and try again.`, 409);
    const remotes = (await git(repoDir, ['remote'])).out.split(/\r?\n/).filter(Boolean);
    if (remotes.includes('origin')) await git(repoDir, ['fetch', '--quiet', '--no-tags', 'origin'], FETCH_TIMEOUT_MS);
    await git(repoDir, ['worktree', 'prune']);
    fs.mkdirSync(path.dirname(worktree), { recursive: true });
    const has = async (ref: string) => (await git(repoDir, ['rev-parse', '--verify', '--quiet', ref])).ok;
    let args: string[];
    let action: 'created' | 'checked-out' = 'checked-out';
    let from: string | null = null;
    if (await has(`refs/heads/${branch}`)) {
      args = ['worktree', 'add', '--quiet', worktree, branch];
    } else if (await has(`refs/remotes/origin/${branch}`)) {
      from = `origin/${branch}`;
      args = ['worktree', 'add', '--quiet', '--track', '-b', branch, worktree, from];
    } else {
      const base = (await detectDefaultBranch(repoDir)) ?? 'HEAD';
      from = base !== 'HEAD' && (await has(`refs/remotes/origin/${base}`)) ? `origin/${base}` : base;
      action = 'created';
      args = ['worktree', 'add', '--quiet', '--no-track', '-b', branch, worktree, from];
    }
    const added = await git(repoDir, args, WORKTREE_TIMEOUT_MS);
    if (!added.ok) throw fail(`git worktree add failed: ${added.err}`, 409);
    return { dir: worktree, action, from };
  });
}

// ---------- the change's repos ----------

/** What the repo resolution reads of a change. */
export interface ChangeRef {
  name: string;
  /** Absolute path of the change folder. */
  dir: string;
  /** Capabilities of its delta specs (for ROUTING.md). */
  capabilities: string[];
}

/** A target before git was asked about it. */
export interface PlannedTarget {
  name: string;
  self: boolean;
  source: TargetRepo['source'];
  known: KnownRepo | null;
  /** REPOS.md's local path, resolved against the store. */
  localPath: string | null;
  remote: { host: string; repo: string } | null;
  note: string | null;
}

const readText = (file: string): string => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};

/** REPOS.local.md's paths override REPOS.md's (the schema's convention for a machine's own checkouts). */
export function readRepoEntries(root: string): RepoEntry[] {
  const shared = parseReposMd(readText(path.join(root, 'REPOS.md')));
  const local = parseReposMd(readText(path.join(root, 'REPOS.local.md')));
  const merged = shared.map((entry) => {
    const own = local.find((item) => item.name.toLowerCase() === entry.name.toLowerCase());
    return own ? { ...entry, path: own.path ?? entry.path, remote: own.remote ?? entry.remote } : entry;
  });
  for (const entry of local) if (!merged.some((item) => item.name.toLowerCase() === entry.name.toLowerCase())) merged.push(entry);
  return merged;
}

/** The names a change gives for its repos, and where they came from. Empty: nothing names them. */
export function targetNames(root: string, change: ChangeRef, entries: RepoEntry[]): { tokens: string[]; source: TargetRepo['source'] } {
  const doc = (name: string) => readText(path.join(change.dir, name));
  for (const file of ['proposal.md', 'design.md']) {
    const tokens = parseAffectedRepos(doc(file));
    if (tokens.length) return { tokens, source: 'proposal' };
  }
  const clarify = doc('clarify.md');
  const fromClarify = parseAffectedRepos(clarify);
  if (fromClarify.length) return { tokens: fromClarify, source: 'clarify' };
  const line = parseAffectedLine(clarify);
  if (line.length) return { tokens: line, source: 'clarify' };
  const routed = routingRepos(readText(path.join(root, 'ROUTING.md')), change.capabilities, entries.map((entry) => entry.name));
  if (routed.length) return { tokens: routed, source: 'routing' };
  if (entries.length === 1) return { tokens: [entries[0]!.name], source: 'repos' };
  return { tokens: [], source: 'store' };
}

/**
 * Maps the change's repo names to scopes, without asking git: a name that is
 * the store itself (or no name at all) is the store; REPOS.md gives local
 * paths and remotes; ambiguous names stay unmapped with a note.
 */
export function planTargets(store: Scope, root: string, change: ChangeRef, scopes: Scope[]): { targets: PlannedTarget[]; decided: boolean } {
  const entries = readRepoEntries(root);
  const { tokens, source } = targetNames(root, change, entries);
  const storeKnown = knownRepoOf(store);
  const self = (note: string | null = null): PlannedTarget => ({
    name: store.label || path.basename(root), self: true, source: 'store', known: storeKnown, localPath: root, remote: null, note,
  });
  if (!tokens.length) {
    const decided = fs.existsSync(path.join(change.dir, 'proposal.md'));
    return { targets: [self()], decided };
  }
  const known = scopes.filter((scope) => scope.id !== store.id).map(knownRepoOf);
  const targets: PlannedTarget[] = [];
  for (const token of tokens.slice(0, MAX_TARGETS)) {
    const parts = token.split('/');
    const entry = entries.find((item) => item.name.toLowerCase() === token.toLowerCase())
      ?? entries.find((item) => item.name.toLowerCase() === parts[parts.length - 1]!.toLowerCase());
    const localPath = entry?.path ? path.resolve(root, entry.path) : null;
    const remote = parseRemote(entry?.remote) ?? (parts.length === 3 ? { host: parts[0]!.toLowerCase(), repo: `${parts[1]}/${parts[2]}` } : null);
    const name = entry?.name ?? token;
    // The store names itself (the single-repo case written out).
    const isStore = (localPath && samePath(localPath, root)) || matchScopes(token, [storeKnown]).length > 0;
    if (isStore) {
      if (!targets.some((target) => target.self)) targets.push({ ...self(), source });
      continue;
    }
    const hits = matchScopes(token, known, localPath);
    const unique = hits.length === 1 ? hits[0]! : null;
    if (unique && targets.some((target) => target.known?.scope.id === unique.scope.id)) continue;
    targets.push({
      name,
      self: false,
      source,
      known: unique,
      localPath,
      remote,
      note: hits.length > 1 ? `"${token}" matches ${hits.map((hit) => hit.scope.label).join(', ')}: name it as owner/name in the proposal` : null,
    });
  }
  return { targets: targets.length ? targets : [self()], decided: true };
}

/** What TargetRepos needs from the core. */
export interface TargetRepoDeps {
  /** Every scope (decorated or not; only id, kind, path, host, repo and label are read). */
  scopes: () => Scope[];
  /** Where a scope's worktrees live (`ScopeStore.worktreePath`). */
  worktreePath: (scope: Scope, slug: string) => string;
  /** The checkout of a scope, cloned on first use (`ScopeStore.ensureCwd`). */
  ensureCwd: (scope: Scope) => Promise<string>;
  /** The pull request of a branch (`GitHubHosts.prFor`); none in tests without gh. */
  prFor?: (host: string, repo: string, branch: string) => Promise<PullRequest | null>;
}

export const worktreeSlug = (change: string) => `openspec-${change.replace(/[^\w.-]+/g, '-')}`;

const prSafe = async (deps: TargetRepoDeps, host: string | null, repo: string | null, branch: string): Promise<PullRequest | null> => {
  if (!deps.prFor || !host || !repo) return null;
  return deps.prFor(host, repo, branch).catch(() => null);
};

/** The `{target repos}` text of the stage prompts. */
export function describeTargets(repos: ChangeRepos, root: string): string | null {
  if (!repos.decided) return null;
  const parts = repos.repos.map((target) => {
    if (target.self) return `this folder (${root}${target.current ? `, on ${target.current}` : ''})`;
    const label = target.repo ?? target.name;
    switch (target.state) {
      case 'ready': return `${label} in its worktree for this change, ${target.dir} (branch ${repos.branch})`;
      case 'missing': return `${label} (no worktree for this change yet: Apply creates it, or Prepare in the OpenSpec panel; do not work in ${target.scopeLabel ? `${target.scopeLabel}'s` : 'its'} own checkout)`;
      case 'no-scope': return `${label} (not set up in howlness${target.suggest?.kind === 'folder' ? `; REPOS.md says ${target.suggest.path}` : ''}: check with me before you use any checkout of it)`;
      default: return `${label} (${target.note ?? 'not usable'})`;
    }
  });
  const ready = repos.repos.some((target) => !target.self && target.state === 'ready');
  return `${parts.join('; ')}${ready ? '. Each worktree belongs to this change: edit, commit and push only there, and do not switch its branch' : ''}`;
}

export const OPEN_PR = 'Open PR';

/** Why Open PR cannot start for this store, or null: it needs a GitHub repo to open the pull request in. */
export function openPrGate(store: { git: boolean; repo: string | null }): string | null {
  if (!store.git) return 'needs the folder to be a git repo';
  if (!store.repo) return 'needs a GitHub remote (origin) to open the pull request in';
  return null;
}

/**
 * The repos of a change for the panel, the prompts and the code checks, and
 * the Prepare action. Git and gh are asked on every call (cheap reads; PRs are
 * cached by the host); the store's own remote is cached for a moment.
 */
export class TargetRepos {
  #deps: TargetRepoDeps;
  #store = new Map<string, { at: number; value: { git: boolean; host: string | null; repo: string | null } }>();

  constructor(deps: TargetRepoDeps) {
    this.#deps = deps;
  }

  /** The store's GitHub repo, read from its scope or `origin`. */
  async storeRemote(scope: Scope, root: string): Promise<{ git: boolean; host: string | null; repo: string | null }> {
    const cached = this.#store.get(root);
    if (cached && Date.now() - cached.at < STORE_TTL_MS) return cached.value;
    let value: { git: boolean; host: string | null; repo: string | null };
    if (scope.kind === 'repo') {
      value = { git: true, host: scope.host ?? null, repo: scope.repo ?? null };
    } else {
      const inside = await git(root, ['rev-parse', '--is-inside-work-tree']);
      const url = inside.ok ? originOf(root) ?? (await git(root, ['remote', 'get-url', 'origin'])).out : null;
      const remote = parseRemote(url);
      value = { git: inside.ok && inside.out === 'true', host: remote?.host ?? null, repo: remote?.repo ?? null };
    }
    this.#store.set(root, { at: Date.now(), value });
    return value;
  }

  /** The change's branch: clarify.md's, else `feat/<change>`. */
  branchOf(change: ChangeRef): { branch: string; source: 'clarify' | 'default' } {
    return readBranch(readText(path.join(change.dir, 'clarify.md')), change.name);
  }

  /** The pull request of a branch in a GitHub repo (null without gh, a remote, or a PR). */
  prOf(remote: { host: string | null; repo: string | null }, branch: string): Promise<PullRequest | null> {
    return prSafe(this.#deps, remote.host, remote.repo, branch);
  }

  async #target(planned: PlannedTarget, branch: string, change: string, root: string, prs: boolean): Promise<TargetRepo> {
    const base: TargetRepo = {
      name: planned.name,
      self: planned.self,
      source: planned.source,
      scopeId: planned.known?.scope.id ?? null,
      scopeLabel: planned.known?.scope.label ?? null,
      host: planned.known?.host ?? planned.remote?.host ?? null,
      repo: planned.known?.repo ?? planned.remote?.repo ?? null,
      dir: null,
      worktree: null,
      state: 'ready',
      current: null,
      changed: 0,
      note: planned.note,
      suggest: null,
      pr: null,
    };
    if (planned.self) {
      const state = await checkoutState(root);
      base.dir = root;
      base.current = state.current;
      base.changed = state.changed;
      if (!state.git) base.note = 'not a git repo';
      else if (state.current !== branch) base.note = `on ${state.current ?? 'a detached HEAD'}: sessions switch to ${branch} before they commit`;
    } else if (!planned.known) {
      base.state = 'no-scope';
      if (planned.localPath && fs.existsSync(planned.localPath)) base.suggest = { kind: 'folder', path: planned.localPath };
      else if (planned.remote) base.suggest = { kind: 'repo', host: planned.remote.host, repo: planned.remote.repo };
      if (!base.note) base.note = planned.localPath ? `${planned.localPath} is not a howlness repo or folder yet` : 'no howlness repo or folder has this name';
    } else {
      const scope = planned.known.scope;
      base.worktree = this.#deps.worktreePath(scope, worktreeSlug(change));
      const own = await checkoutState(scope.path);
      if (own.git && own.current === branch) {
        base.dir = scope.path;
      } else if (fs.existsSync(path.join(base.worktree, '.git'))) {
        base.dir = base.worktree;
      } else if (own.git) {
        base.dir = await worktreeWithBranch(scope.path, branch);
      } else if (scope.kind === 'folder') {
        base.state = 'error';
        base.note = fs.existsSync(scope.path) ? `${scope.path} is not a git repo` : `${scope.path} does not exist`;
      }
      if (base.dir) {
        const state = base.dir === scope.path ? own : await checkoutState(base.dir);
        base.current = state.current;
        base.changed = state.changed;
        if (state.current !== branch) base.note = `the worktree is on ${state.current ?? 'a detached HEAD'}, not ${branch}`;
      } else if (base.state === 'ready') {
        base.state = 'missing';
      }
    }
    // A folder scope has no GitHub repo of its own: the checkout's `origin` tells which one its pull request is in.
    if (prs && !planned.self && base.dir && !(base.host && base.repo)) {
      const remote = await remoteRepo(base.dir).catch(() => null);
      if (remote) { base.host = remote.host; base.repo = remote.repo; }
    }
    if (prs && !planned.self) base.pr = await prSafe(this.#deps, base.host, base.repo, branch);
    return base;
  }

  /** The repos of a change, their branch state and pull requests. */
  async resolve(scope: Scope, root: string, change: ChangeRef, options: { prs?: boolean } = {}): Promise<ChangeRepos> {
    const prs = options.prs !== false;
    const { branch, source } = this.branchOf(change);
    const { targets, decided } = planTargets(scope, root, change, this.#deps.scopes());
    const [repos, remote, storeState] = await Promise.all([
      Promise.all(targets.map((target) => this.#target(target, branch, change.name, root, prs))),
      this.storeRemote(scope, root),
      checkoutState(root),
    ]);
    const storePr = prs ? await prSafe(this.#deps, remote.host, remote.repo, branch) : null;
    for (const target of repos) if (target.self) target.pr = storePr;
    return {
      change: change.name,
      branch,
      branchSource: source,
      decided,
      store: { current: storeState.current, host: remote.host, repo: remote.repo, pr: storePr },
      repos,
      missing: repos.filter((target) => target.state === 'missing').length,
    };
  }

  /** Creates the missing worktrees on the change's branch (cloning a repo scope on first use). */
  async prepare(scope: Scope, root: string, change: ChangeRef): Promise<PrepareReposResult> {
    const { branch } = this.branchOf(change);
    const { targets } = planTargets(scope, root, change, this.#deps.scopes());
    const results: PrepareReposResult['results'] = [];
    for (const target of targets) {
      if (target.self || !target.known) {
        results.push({ name: target.name, action: 'skipped', dir: target.self ? root : null, note: target.self ? 'the store itself' : 'not a howlness repo or folder' });
        continue;
      }
      const known = target.known.scope;
      try {
        const repoDir = known.kind === 'repo' ? await this.#deps.ensureCwd(known) : known.path;
        const done = await ensureBranchWorktree(repoDir, this.#deps.worktreePath(known, worktreeSlug(change.name)), branch);
        results.push({ name: target.name, action: done.action, dir: done.dir, note: done.from ? `from ${done.from}` : null });
      } catch (error) {
        results.push({ name: target.name, action: 'failed', dir: null, note: error instanceof Error ? error.message : String(error) });
      }
    }
    return { repos: await this.resolve(scope, root, change), results };
  }
}
