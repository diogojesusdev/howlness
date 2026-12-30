import type {
  ChangeDetail,
  ChangeRepos,
  ChangeReport,
  CheckState,
  CodeChange,
  PrComments,
  ReportFlag,
  ReportRepo,
  ReportSpecs,
  ReportTone,
  TargetRepo,
} from '@howlness/protocol';
import { stateKind } from './stages.js';
import { isOpenComment } from '../../prCommentRules.js';

/**
 * The status of a change as data: for each code repo only what needs the user's attention (failing CI, comments
 * from other people, work that is not on GitHub yet), plus the change's own tasks, review and sessions. Pure:
 * `gatherReport` (report-gather.ts) reads GitHub and git, this turns the facts into flags. The same report feeds
 * the `howl-status` block and the text `openspec_status` returns, so the agent and the screen never disagree.
 */

const FAILED = ['failure', 'timed_out', 'cancelled', 'action_required', 'error'];
const PENDING_OK = ['success', 'neutral', 'skipped'];
const NAMES_SHOWN = 3;
const TONE_ORDER: Record<ReportTone, number> = { bad: 0, warn: 1, info: 2, ok: 3 };

/** What was read for one repo, beyond what `ChangeRepos` already holds. */
export interface RepoFacts {
  comments: PrComments | null;
  /** Why the comments or checks could not be read (GitHub unreachable, no checkout). */
  error: string | null;
  checks: Array<{ name: string; state: string; notStarted?: string }> | null;
  local: { changed: number; unpushed: number | null; behind: number; lastCommitAt: string | null } | null;
  /** Files under the change's own folder that are not committed (only the repo that holds openspec/). */
  specChanged: number;
  /** Approving reviews the PR's base branch requires; null when none is set or the settings could not be read. */
  requiredApprovals?: number | null;
  /** Whether that number could be read (false: the branch's protection settings were unreadable, so "none required" is not claimed). */
  requiredApprovalsKnown?: boolean;
  /** Commits the base branch has that the PR's branch lacks; null when it could not be counted. */
  behindBy?: number | null;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

const list = (names: string[]): string => (names.length > NAMES_SHOWN
  ? `${names.slice(0, NAMES_SHOWN).join(', ')} +${names.length - NAMES_SHOWN}`
  : names.join(', '));

export const worstTone = (flags: ReportFlag[]): ReportTone => flags.reduce<ReportTone>((tone, flag) => (TONE_ORDER[flag.tone] < TONE_ORDER[tone] ? flag.tone : tone), 'ok');

/** Open comments of other people: not handled, not marked addressed, not the signed-in user's own. A bot's comment counts, as it does in the comments panel. */
export function openComments(comments: PrComments): PrComments['items'] {
  return comments.items.filter((item) => isOpenComment(item) && (!comments.viewer || item.author.toLowerCase() !== comments.viewer.toLowerCase()));
}

export function commentSummary(comments: PrComments, lastCommitAt: string | null): NonNullable<ReportRepo['comments']> {
  const open = openComments(comments);
  const byAuthor = new Map<string, number>();
  for (const item of open) {
    const who = item.authorName || item.author;
    byAuthor.set(who, (byAuthor.get(who) ?? 0) + 1);
  }
  const since = lastCommitAt ? Date.parse(lastCommitAt) : NaN;
  const fresh = Number.isNaN(since) ? 0 : open.filter((item) => {
    const written = Date.parse(item.messages.at(-1)?.createdAt ?? item.createdAt ?? '');
    return !Number.isNaN(written) && written > since;
  }).length;
  return {
    open: open.length,
    byAuthor: [...byAuthor].map(([author, count]) => ({ author, count })).sort((a, b) => b.count - a.count || a.author.localeCompare(b.author)),
    sinceLastCommit: fresh,
  };
}

const failingNames = (checks: RepoFacts['checks']): string[] => (checks ?? [])
  .filter((check) => !check.notStarted && FAILED.includes(check.state.toLowerCase())).map((check) => check.name);

/** "Approved 1/2", "Approvals 0/2", or "1 approval" when the required number is unknown; nothing when no one approved and none is required. */
export function approvalFlag(pr: NonNullable<ReportRepo['pr']>): ReportFlag | null {
  const given = pr.approvals ?? (pr.review === 'approved' ? null : 0);
  const required = pr.requiredApprovals ?? null;
  if (given === null) return { tone: 'ok', text: 'Approved' };
  if (required) return { tone: given >= required ? 'ok' : 'info', text: `${given > 0 ? 'Approved' : 'Approvals'} ${given}/${required}` };
  return given > 0 ? { tone: 'ok', text: plural(given, 'approval') } : null;
}

function repoFlags(target: TargetRepo | null, branch: string, facts: RepoFacts, report: Omit<ReportRepo, 'flags'>): ReportFlag[] {
  const flags: ReportFlag[] = [];
  const pr = report.pr;
  if (target && target.state !== 'ready') {
    const text = target.state === 'missing' ? 'No checkout of this change yet' : target.state === 'no-scope' ? 'Not added to howlness yet' : 'The checkout could not be read';
    flags.push({ tone: target.state === 'error' ? 'bad' : 'warn', text: target.note ? `${text}: ${target.note}` : text });
  }
  if (report.current && report.current !== branch) flags.push({ tone: 'warn', text: `Checkout is on ${report.current}, not ${branch}` });
  if (pr) {
    if (pr.state === 'MERGED') flags.push({ tone: 'ok', text: 'Merged' });
    else if (pr.state === 'CLOSED') flags.push({ tone: 'warn', text: 'Closed without merging' });
    else {
      if (pr.draft) flags.push({ tone: 'info', text: 'Draft' });
      if (pr.conflict) flags.push({ tone: 'bad', text: `Conflicts with ${pr.base ?? 'its base branch'}` });
      if (report.notStarted) flags.push({ tone: 'warn', text: `Checks did not start: ${report.notStarted}` });
      if (report.failingChecks.length) flags.push({ tone: 'bad', text: `CI failing: ${list(report.failingChecks)}` });
      else if (report.pendingChecks) flags.push({ tone: 'info', text: `CI running (${report.pendingChecks} pending)` });
      if (pr.review === 'changes_requested') flags.push({ tone: 'bad', text: 'Changes requested' });
      const approval = approvalFlag(pr);
      if (approval) flags.push(approval);
      const comments = report.comments;
      if (comments?.open) {
        const who = comments.byAuthor.map((item) => `${item.count} from ${item.author}`);
        const fresh = comments.sinceLastCommit ? `, ${comments.sinceLastCommit} newer than your last commit` : '';
        flags.push({ tone: 'warn', text: `${plural(comments.open, 'open comment')}: ${list(who)}${fresh}` });
      }
    }
  } else if (target?.state === 'ready' || !target) {
    flags.push({ tone: 'info', text: 'No pull request yet' });
  }
  const local = report.local;
  if (local) {
    if (local.changed) flags.push({ tone: 'warn', text: `${plural(local.changed, 'uncommitted file')}` });
    if (local.unpushed) flags.push({ tone: 'warn', text: `${plural(local.unpushed, 'commit')} not pushed` });
    if (local.behind) flags.push({ tone: 'info', text: `${local.behind} behind its remote branch` });
  }
  if (facts.specChanged) flags.push({ tone: 'warn', text: `${plural(facts.specChanged, 'change file')} under openspec/ not committed` });
  if (facts.error) flags.push({ tone: 'info', text: `Could not read everything: ${facts.error}` });
  return flags;
}

/** A target repo (or the store's own repo) and what was read about it. */
export interface RepoInput {
  name: string;
  self: boolean;
  target: TargetRepo | null;
  host: string | null;
  repo: string | null;
  current: string | null;
  pr: TargetRepo['pr'];
  facts: RepoFacts;
}

/** The repos of a change as inputs: every target, and the store's own repo when it is not a target but has a pull request. */
export function repoInputs(repos: ChangeRepos, storeName: string, facts: (name: string) => RepoFacts): RepoInput[] {
  const inputs: RepoInput[] = repos.repos.map((target) => ({
    name: target.name, self: target.self, target, host: target.host, repo: target.repo, current: target.current, pr: target.pr, facts: facts(target.name),
  }));
  if (!repos.repos.some((target) => target.self) && repos.store.pr) {
    inputs.push({ name: storeName, self: true, target: null, host: repos.store.host, repo: repos.store.repo, current: repos.store.current, pr: repos.store.pr, facts: facts(storeName) });
  }
  return inputs;
}

/**
 * The store's own repo as an input for the graph's specs lane: absent when a target already is the store (`self`: its
 * lane carries the same branch and pull request), or when the store has no repo to read at all. Unlike `repoInputs`, a
 * store without a pull request still counts: the lane shows the commit and push steps before the PR exists.
 */
export function specsInput(repos: ChangeRepos, storeName: string, facts: (name: string) => RepoFacts): RepoInput | null {
  if (repos.repos.some((target) => target.self)) return null;
  const store = repos.store;
  if (!store.current && !store.repo && !store.pr) return null;
  return { name: storeName, self: true, target: null, host: store.host, repo: store.repo, current: store.current, pr: store.pr, facts: facts(storeName) };
}

/** One repo's facts as the report holds them, flags left out. */
function repoBase(item: RepoInput, branch: string): Omit<ReportRepo, 'flags'> {
  const pr = item.pr;
  const notStarted = item.facts.checks?.find((check) => check.notStarted)?.notStarted;
  const base: Omit<ReportRepo, 'flags'> = {
    name: item.name,
    self: item.self,
    host: item.host,
    repo: item.repo,
    branch,
    current: item.current,
    pr: pr ? {
      number: pr.number, title: pr.title, url: pr.url, state: pr.state, draft: pr.draft, review: pr.review ?? null,
      ...(pr.approvers && { approvals: pr.approvers.length }),
      requiredApprovals: item.facts.requiredApprovals ?? null,
      requiredApprovalsKnown: item.facts.requiredApprovalsKnown === true,
      behindBy: item.facts.behindBy ?? null,
      ...(pr.baseRef ? { base: pr.baseRef } : {}),
      ...(pr.conflict ? { conflict: true } : {}),
    } : null,
    failingChecks: failingNames(item.facts.checks),
    failedCount: item.facts.checks ? failingNames(item.facts.checks).length : pr?.checks?.failing,
    passingChecks: item.facts.checks ? item.facts.checks.filter((check) => check.state.toLowerCase() === 'success').length : pr?.checks?.passing,
    ...(item.facts.comments?.complete === false && { commentsIncomplete: true }),
    ...(item.facts.error && { coverageError: item.facts.error }),
    ...(notStarted ? { notStarted } : {}),
    pendingChecks: item.facts.checks
      ? item.facts.checks.filter((check) => !FAILED.includes(check.state.toLowerCase()) && !PENDING_OK.includes(check.state.toLowerCase())).length
      : pr?.checks?.pending ?? 0,
    comments: item.facts.comments ? commentSummary(item.facts.comments, item.facts.local?.lastCommitAt ?? null) : null,
    local: item.facts.local ? { changed: item.facts.local.changed, unpushed: item.facts.local.unpushed, behind: item.facts.local.behind, lastCommitAt: item.facts.local.lastCommitAt } : null,
  };
  // A failing count from the PR list without names (the detail call failed) still has to be shown.
  if (pr?.checks?.failing && base.failingChecks.length === 0 && !item.facts.checks) base.failingChecks = [`${plural(pr.checks.failing, 'check')}`];
  return base;
}

/** Git times for committed files, local edit times otherwise. Missing evidence cannot confirm a pass. */
function verification(detail: ChangeDetail, at?: number, code?: CodeChange[]): ChangeReport['verification'] {
  const verify = detail.documents?.find((doc) => doc.name === 'verify.md');
  if (!verify) return 'Not run';
  if (!at || !code?.length) return 'Unavailable';
  if (code.some((place) => Date.parse(place.changedAt ?? '') > at)) return 'Stale';
  if (code.some((place) => place.error || !Date.parse(place.changedAt ?? ''))) return 'Unavailable';
  const decision = /^\s*DECISION:\s*(PASS|PASS_WITH_WARNINGS|FAIL)\s*$/im.exec(verify.text)?.[1]?.toUpperCase();
  return decision === 'PASS' ? 'Passed' : decision === 'FAIL' ? 'Failed' : decision === 'PASS_WITH_WARNINGS' ? 'Passed with warnings' : 'Unavailable';
}

function codeReview(checks: CheckState[]): ChangeReport['codeReview'] {
  const review = checks.find((check) => check.name.toLowerCase() === 'code review');
  if (!review) return 'Unavailable';
  if (review.running) return 'Running';
  if (review.run.kind === 'never') return 'Not run';
  if (review.run.kind === 'stale') return 'Stale';
  switch (review.result?.status) {
    case 'pass': return 'Complete';
    case 'findings': return 'Findings';
    case 'stopped': return 'Stopped';
    case 'fail': case 'error': return 'Failed';
    case 'unknown': return 'Unavailable';
    default: return 'Complete'; // Legacy reviews tracked completion without a verdict.
  }
}

export function buildReport(input: {
  verifyAt?: number;
  code?: CodeChange[];
  detail: ChangeDetail;
  checks: CheckState[];
  branch: string;
  repos: RepoInput[];
  /** The store's own repo for the specs lane; it adds no flags and does not move the headline. */
  specs?: RepoInput | null;
  now?: Date;
}): ChangeReport {
  const { detail, checks, branch } = input;
  const repos: ReportRepo[] = input.repos.map((item) => {
    const base = repoBase(item, branch);
    return { ...base, flags: repoFlags(item.target, branch, item.facts, base) };
  });
  const specs: ReportSpecs | null = input.specs ? { ...repoBase(input.specs, branch), changeFiles: input.specs.facts.specChanged } : null;

  const flags: ReportFlag[] = [];
  const review = detail.review;
  if (detail.artifacts.some((artifact) => artifact.id === 'review')) {
    if (!review) flags.push({ tone: 'info', text: 'No spec review yet' });
    else if (!review.passed) flags.push({ tone: review.verdict === 'REVISE' ? 'bad' : 'warn', text: `Review: ${review.verdict ?? 'no verdict'}${review.changesApplied === 'no' ? ', changes not applied' : ''}` });
  }
  for (const check of checks) {
    if (check.run.kind === 'stale') flags.push({ tone: 'warn', text: `${check.name} is out of date: the code changed after it ran` });
    else if (check.run.kind === 'never' && detail.step !== 'Propose' && check.enabled) flags.push({ tone: 'info', text: `${check.name} has not run` });
  }
  const sessions = detail.sessions.filter((session) => !session.archivedAt);
  const waiting = sessions.filter((session) => stateKind(session) === 'needs').length;
  const running = sessions.filter((session) => stateKind(session) === 'running').length;
  if (waiting) flags.push({ tone: 'warn', text: `${plural(waiting, 'session')} waiting for you` });

  const items = detail.taskList?.items ?? [];
  const openSections: ChangeReport['openSections'] = [];
  for (const item of items) {
    const section = item.section || 'Tasks';
    let entry = openSections.find((candidate) => candidate.section === section);
    if (!entry) openSections.push(entry = { section, done: 0, total: 0 });
    entry.total += 1;
    if (item.done) entry.done += 1;
  }
  const unfinished = openSections.filter((section) => section.done < section.total);
  const tasks = detail.taskList ? { done: detail.taskList.done, total: detail.taskList.total } : detail.tasks;

  const all = [...flags, ...repos.flatMap((repo) => repo.flags)];
  const bad = all.filter((flag) => flag.tone === 'bad').length;
  const warn = all.filter((flag) => flag.tone === 'warn').length;
  const headline: ReportFlag = bad
    ? { tone: 'bad', text: `${plural(bad, 'blocker')}${warn ? ` and ${plural(warn, 'thing')} to look at` : ''}` }
    : warn
      ? { tone: 'warn', text: `${plural(warn, 'thing')} to look at` }
      : { tone: 'ok', text: 'Nothing needs your attention' };

  return {
    change: detail.name,
    verification: verification(detail, input.verifyAt, input.code),
    codeReview: codeReview(checks),
    title: detail.title,
    readAt: (input.now ?? new Date()).toISOString(),
    step: detail.step,
    label: detail.label,
    tasks,
    openSections: unfinished,
    review: review ? { verdict: review.verdict ?? 'no verdict', tone: review.passed ? 'ok' : review.verdict === 'REVISE' ? 'bad' : 'warn' } : null,
    sessions: { total: sessions.length, running, waiting },
    flags,
    repos,
    specs,
    headline,
  };
}

const marker: Record<ReportTone, string> = { bad: '✗', warn: '!', info: '·', ok: '✓' };

/** The report as text for `openspec_status`, PRs as chip links so the agent can paste them into its answer. */
export function reportText(report: ChangeReport): string {
  const lines = [`Status verdict: ${report.headline.text}.`];
  if (report.tasks) lines.push(`Tasks ${report.tasks.done}/${report.tasks.total}${report.openSections.length ? `; open in ${list(report.openSections.map((section) => `${section.section} (${section.done}/${section.total})`))}` : ''}`);
  for (const flag of report.flags) lines.push(`${marker[flag.tone]} ${flag.text}`);
  for (const repo of report.repos) {
    const pr = repo.pr ? ` · [#${repo.pr.number}](${repo.pr.url} "${repo.pr.title.replace(/"/g, "'")}") ${repo.pr.state.toLowerCase()}` : '';
    lines.push(`Repo ${repo.name}${repo.repo ? ` (${repo.repo})` : ''}${pr}${repo.current ? ` · on ${repo.current}` : ''}`);
    if (repo.flags.length === 0) lines.push('  ✓ nothing needs attention');
    for (const flag of repo.flags) lines.push(`  ${marker[flag.tone]} ${flag.text}`);
  }
  return lines.join('\n');
}
