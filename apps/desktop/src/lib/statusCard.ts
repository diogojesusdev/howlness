import type { ChangeReport, ReportFlag, ReportRepo } from '@howlness/protocol';

const count = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's');

function row(repo: ReportRepo) {
  const { pr, local, comments } = repo;
  const gaps: string[] = [];
  const facts: string[] = [];
  const details: string[] = [];
  if (repo.coverageError) gaps.push(repo.coverageError);
  if (!pr) {
    facts.push('No PR reported');
    gaps.push('No pull request information');
  } else if (pr.state === 'OPEN') {
    const failed = repo.failedCount ?? repo.failingChecks.length;
    if (repo.notStarted) facts.push('Checks did not start');
    else if (failed) facts.push(count(failed, 'failed check'));
    else if (repo.pendingChecks) facts.push(count(repo.pendingChecks, 'pending check'));
    else if (repo.passingChecks) facts.push('Checks passed');
    else {
      facts.push('Checks unavailable');
      gaps.push('Checks unavailable');
    }
    if (comments) {
      const open = (repo.commentsIncomplete ? 'At least ' : '') + count(comments.open, 'open comment');
      if (comments.open) facts.push(open);
      details.push(open + (comments.byAuthor.length ? ' · ' + comments.byAuthor.map(({ author, count }) => count + ' from ' + author).join(', ') : ''));
    }
    if (!comments || repo.commentsIncomplete) gaps.push(comments ? 'Comments incomplete' : 'Comments unavailable');
    if (!pr.requiredApprovalsKnown) gaps.push('Approval requirement unavailable');
    if (pr.approvals == null) gaps.push('Approval count unavailable');
    if (pr.requiredApprovalsKnown && pr.requiredApprovals && pr.approvals != null) {
      facts.push(pr.approvals + ' of ' + count(pr.requiredApprovals, 'approval'));
    }
    details.push(pr.requiredApprovalsKnown ? count(pr.requiredApprovals ?? 0, 'approval') + ' required' : 'Approval requirement unavailable');
    if (pr.approvals != null) details.push(count(pr.approvals, 'approval') + ' received');
  }
  if (local?.unpushed == null) gaps.push(local ? 'Unpushed commits unavailable' : 'Local Git status unavailable');
  else details.push(count(local.unpushed, 'unpushed commit'));
  if (repo.failingChecks.length) details.push('Failed checks · ' + repo.failingChecks.join(', '));
  for (const flag of repo.flags) {
    if (repo.coverageError && flag.text.includes(repo.coverageError)) continue;
    if (comments && /^\d+ open comments?:/.test(flag.text)) continue;
    if (repo.failingChecks.length && flag.text.startsWith('CI failing:')) continue;
    if (local?.unpushed && flag.text.endsWith('not pushed')) continue;
    if (/^(Approved|Approvals) \d+\//.test(flag.text)) continue;
    details.push(flag.text);
  }
  return { repo, facts: facts.join(' · '), details: [...new Set([...details, ...gaps])], gaps };
}

/** What a flag is about, so the card can put the action that answers it beside it. */
export type FlagSource = { kind: 'ci' | 'comments'; repo: string } | { kind: 'verification' | 'codeReview' };

function flagSource(repo: ReportRepo, text: string): FlagSource | undefined {
  if (text.startsWith('CI failing:')) return { kind: 'ci', repo: repo.name };
  if (/^\d+ open comments?:/.test(text)) return { kind: 'comments', repo: repo.name };
  return undefined;
}

export function statusCard(report: ChangeReport) {
  const repos = [...report.repos];
  if (report.specs && !repos.some((repo) => repo.self)) repos.push({ ...report.specs, flags: [] });
  const rows = repos.sort((a, b) => Number(b.self) - Number(a.self)).map(row);
  const flags: Array<ReportFlag & { source?: FlagSource }> = [...report.flags, ...repos.flatMap((repo) => repo.flags.map((flag) => ({ ...flag, text: repo.name + ' · ' + flag.text, source: flagSource(repo, flag.text) })))];
  if (report.verification === 'Failed' || report.verification === 'Stale') flags.push({
    tone: report.verification === 'Failed' ? 'bad' : 'warn',
    text: report.verification === 'Failed' ? 'Verification failed' : 'Verification is stale. Code changed after verification.',
    source: { kind: 'verification' },
  });
  if (report.codeReview === 'Failed' || report.codeReview === 'Findings') {
    flags.push({ tone: report.codeReview === 'Failed' ? 'bad' : 'warn', text: report.codeReview === 'Failed' ? 'Code review failed' : 'Code review has findings', source: { kind: 'codeReview' } });
  }
  const attention = flags.find((flag) => flag.tone === 'bad') ?? flags.find((flag) => flag.tone === 'warn');
  const gaps = rows.flatMap(({ repo, gaps }) => gaps.map((gap) => repo.name + ' · ' + gap));
  if (report.coverageGap) gaps.push(report.coverageGap);
  if (!repos.some((repo) => repo.self)) gaps.push('Specs repository unavailable');
  if (!report.tasks) gaps.push('Task progress unavailable');
  if (!report.verification || report.verification === 'Unavailable') gaps.push('Verification result or code dates unavailable');
  if (!report.codeReview || report.codeReview === 'Unavailable') gaps.push('Code review status unavailable');
  return { attention, rows, gaps };
}
