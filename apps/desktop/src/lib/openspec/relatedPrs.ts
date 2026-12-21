import type { IconName } from '../icons';
import type { PullRequest, RelatedPr, RelatedPrReason, RelatedPrState, ReportTone } from '@howlness/protocol';

/** One tracked PR's identity, the same way the engine writes it: host and repo are case-insensitive. */
export const relatedKey = (pr: Pick<RelatedPr, 'host' | 'repo' | 'number'>): string => `${pr.host.toLowerCase()}/${pr.repo.toLowerCase()}#${pr.number}`;

/**
 * What the Related PRs section can do for a change: an archived change still reads its tracked pull requests (and their
 * standing, and can be read again), but the engine refuses adding or removing them on an archived change, so its panel
 * leaves those controls out.
 */
export function relatedPrsActions(archived: boolean): { add: boolean; remove: boolean; refresh: boolean } {
  return { add: !archived, remove: !archived, refresh: true };
}

/**
 * The next read laid over the last one: a row whose read failed keeps what was last known about it and carries the new
 * error, so a flaky network never turns a row into an empty shell. A first read that failed stays as it is.
 */
export function mergeRelatedPrs(previous: RelatedPrState[] | null, next: RelatedPrState[]): RelatedPrState[] {
  if (!previous?.length) return next;
  const before = new Map(previous.map((pr) => [relatedKey(pr), pr]));
  return next.map((pr) => {
    const known = before.get(relatedKey(pr));
    if (!pr.error || !known || known.error || known.state === null) return pr;
    return { ...known, agent: pr.agent, error: pr.error };
  });
}

export interface RelatedChip {
  id: string;
  text: string;
  tone: 'ok' | 'warn' | 'err' | 'info' | '';
  icon?: IconName;
  title: string;
}

const toneOf = (tone: ReportTone): RelatedChip['tone'] => (tone === 'bad' ? 'err' : tone);

/**
 * The small status chips of one row: conflicts, approvals, behind base, and merged / closed / draft. Nothing for a row
 * that could not be read.
 */
export function relatedChips(pr: RelatedPrState): RelatedChip[] {
  if (pr.state === null) return [];
  if (pr.state === 'MERGED') return [{ id: 'merged', text: 'Merged', tone: 'ok', icon: 'git-merge', title: 'This pull request is merged' }];
  if (pr.state === 'CLOSED') return [{ id: 'closed', text: 'Closed', tone: 'err', icon: 'circle-x', title: 'This pull request was closed without merging' }];
  const chips: RelatedChip[] = [];
  // First: until they are resolved, nothing else about the row can be acted on.
  if (pr.conflict) {
    chips.push({ id: 'conflict', text: 'Conflicts', tone: 'err', icon: 'triangle-alert', title: `Merging this pull request conflicts with ${pr.base ?? 'its base branch'}: resolve the conflicts in its checkout first` });
  }
  if (pr.draft) chips.push({ id: 'draft', text: 'Draft', tone: '', title: 'A draft: not ready for review yet' });
  if (pr.approval) {
    const need = pr.requiredApprovals ? ` of the ${pr.requiredApprovals} the base branch requires` : '';
    chips.push({ id: 'approval', text: pr.approval.text, tone: toneOf(pr.approval.tone), icon: 'check', title: `${pr.approvals ?? 0} approving review${pr.approvals === 1 ? '' : 's'}${need}` });
  }
  if (pr.behindBy !== null) {
    chips.push(pr.behindBy > 0
      ? { id: 'behind', text: `${pr.behindBy} behind`, tone: 'warn', icon: 'git-branch', title: `The branch is ${pr.behindBy} commit${pr.behindBy === 1 ? '' : 's'} behind ${pr.base ?? 'its base'}: update it before merging` }
      : { id: 'behind', text: 'Up to date', tone: '', icon: 'git-branch', title: `The branch has everything ${pr.base ?? 'its base'} has` });
  }
  return chips;
}

/** A pull request number from what the user typed: `12`, `#12`, or a pull request link. */
export function parsePrNumber(text: string): number | null {
  const value = text.trim();
  const match = /^#?(\d{1,8})$/.exec(value) ?? /\/pull\/(\d{1,8})(?:[/?#]|$)/.exec(value);
  const number = match ? Number(match[1]) : NaN;
  return Number.isInteger(number) && number > 0 ? number : null;
}

const REASON_RANK: Record<RelatedPrReason['kind'], number> = { branch: 4, key: 3, mention: 2, own: 1 };

/** The chip tone of a suggestion reason: the strong signals (same branch, a key) stand out. */
export const reasonTone = (reason: RelatedPrReason): 'info' | '' => (reason.kind === 'branch' || reason.kind === 'key' ? 'info' : '');

/** Suggested PRs the user has not tracked yet, so one that was just tracked leaves the list while the panel stays open. */
export function untracked<T extends Pick<RelatedPr, 'host' | 'repo' | 'number'>>(items: T[], tracked: RelatedPr[]): T[] {
  const taken = new Set(tracked.map(relatedKey));
  return items.filter((item) => !taken.has(relatedKey(item)));
}

export interface OpenPrRow { pr: PullRequest; reasons: RelatedPrReason[] }

/**
 * Who opened a PR, as the pick list shows it under the number: their profile name, and the login that identifies the
 * account. The login stands in when the person set no name, so the row never goes blank.
 */
export function authorLabel(pr: Pick<PullRequest, 'author'>): { name: string; login: string } | null {
  const login = pr.author?.login?.trim();
  if (!login) return null;
  return { name: pr.author?.name?.trim() || login, login };
}

/** A repo's open PRs for the pick list: the ones that look related to the change first (best reason first), then the rest in the order GitHub gave. */
export function openPrRows(prs: PullRequest[], hints: Record<number, RelatedPrReason[]>, host: string, repo: string, tracked: RelatedPr[]): OpenPrRow[] {
  const rows = untracked(prs.map((pr) => ({ host, repo, number: pr.number, pr, reasons: hints[pr.number] ?? [] })), tracked);
  const score = (row: OpenPrRow) => Math.max(0, ...row.reasons.map((reason) => REASON_RANK[reason.kind]));
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => score(b.row) - score(a.row) || a.index - b.index)
    .map(({ row }) => ({ pr: row.pr, reasons: row.reasons }));
}

/** What to tell the user when the open-PR list could not be read; the engine's router answers a path it does not know with a bare "not found". */
export function openListHint(message: string): string {
  return /^not found$/i.test(message.trim())
    ? 'This engine does not know that list yet: restart howlness to load the new version'
    : message;
}
