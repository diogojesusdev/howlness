import type { IconName } from '../icons';
import type { RelatedPr, RelatedPrState, ReportTone } from '@howlness/protocol';

/** One tracked PR's identity, the same way the engine writes it: host and repo are case-insensitive. */
export const relatedKey = (pr: Pick<RelatedPr, 'host' | 'repo' | 'number'>): string => `${pr.host.toLowerCase()}/${pr.repo.toLowerCase()}#${pr.number}`;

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

/** The small status chips of one row: approvals, behind base, and merged / closed / draft. Nothing for a row that could not be read. */
export function relatedChips(pr: RelatedPrState): RelatedChip[] {
  if (pr.state === null) return [];
  if (pr.state === 'MERGED') return [{ id: 'merged', text: 'Merged', tone: 'ok', icon: 'git-merge', title: 'This pull request is merged' }];
  if (pr.state === 'CLOSED') return [{ id: 'closed', text: 'Closed', tone: 'err', icon: 'circle-x', title: 'This pull request was closed without merging' }];
  const chips: RelatedChip[] = [];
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
