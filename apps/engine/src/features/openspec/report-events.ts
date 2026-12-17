import type { ChangeReport, NextStepEvent, ReportRepo } from '@howlness/protocol';

/**
 * What changed between two reads of a change's repo report: a pull request opened, merged or closed, the CI result of a
 * pull request, work that went to the remote. Pure; `report-gather.ts` keeps the previous read and calls this on the next.
 * Best first: a CI change matters more than a push, a push more than a pull request's state.
 */

/** The name a repo goes by in the change's code facts: the same as the code place (`owner/name`) when it has one. */
export const repoPlace = (repo: Pick<ReportRepo, 'name' | 'repo'>): string => repo.repo ?? repo.name;

const ciKey = (repo: ReportRepo): string => `${[...repo.failingChecks].sort().join(',')}|${repo.pendingChecks}`;

export function reportEvents(previous: ChangeReport | null, next: ChangeReport): NextStepEvent[] {
  if (!previous) return [];
  const before = new Map(previous.repos.map((repo) => [repo.name, repo]));
  const ci: NextStepEvent[] = [];
  const pushed: NextStepEvent[] = [];
  const pr: NextStepEvent[] = [];
  for (const repo of next.repos) {
    const old = before.get(repo.name);
    if (!old) continue;
    const place = repoPlace(repo);
    if ((old.pr?.number ?? null) !== (repo.pr?.number ?? null) || (old.pr?.state ?? null) !== (repo.pr?.state ?? null)) pr.push({ kind: 'pr_changed', repo: place });
    else if (repo.pr && old.pr && ciKey(old) !== ciKey(repo)) ci.push({ kind: 'ci_changed', repo: place });
    if ((old.local?.unpushed ?? 0) > 0 && repo.local && repo.local.unpushed === 0) pushed.push({ kind: 'pushed', repo: place });
  }
  return [...ci, ...pushed, ...pr];
}
