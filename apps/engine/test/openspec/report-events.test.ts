import { describe, expect, it } from 'vitest';
import type { ChangeReport, ReportRepo } from '@howlness/protocol';
import { repoPlace, reportEvents } from '../../src/features/openspec/report-events.js';

const repo = (over: Partial<ReportRepo> = {}): ReportRepo => ({
  name: 'api', self: false, host: 'github.com', repo: 'acme/api', branch: 'change/x', current: 'change/x',
  pr: { number: 21, title: 't', url: 'u', state: 'OPEN', draft: false, review: null }, failingChecks: [], pendingChecks: 0, comments: null,
  local: { changed: 0, unpushed: 0, behind: 0 }, flags: [], ...over,
});
const report = (...repos: ReportRepo[]): ChangeReport => ({ change: 'x', repos } as unknown as ChangeReport);

describe('report events', () => {
  it('names a repo like its code place: owner/name when it has one', () => {
    expect(repoPlace(repo())).toBe('acme/api');
    expect(repoPlace(repo({ repo: null }))).toBe('api');
  });

  it('says nothing for a first read or an unchanged one', () => {
    expect(reportEvents(null, report(repo()))).toEqual([]);
    expect(reportEvents(report(repo()), report(repo()))).toEqual([]);
  });

  it('finds a CI change, a push and a pull request change, in that order', () => {
    const before = report(repo({ local: { changed: 0, unpushed: 2, behind: 0 } }), repo({ name: 'web', repo: 'acme/web', pr: null }));
    const next = report(
      repo({ failingChecks: ['unit'], local: { changed: 0, unpushed: 0, behind: 0 } }),
      repo({ name: 'web', repo: 'acme/web', pr: { number: 4, title: 't', url: 'u', state: 'OPEN', draft: false, review: null } }),
    );
    expect(reportEvents(before, next)).toEqual([
      { kind: 'ci_changed', repo: 'acme/api' },
      { kind: 'pushed', repo: 'acme/api' },
      { kind: 'pr_changed', repo: 'acme/web' },
    ]);
  });

  it('treats CI going from pending to done, and a merge, as changes; a repo seen for the first time is not one', () => {
    expect(reportEvents(report(repo({ pendingChecks: 2 })), report(repo()))).toEqual([{ kind: 'ci_changed', repo: 'acme/api' }]);
    const merged = repo({ pr: { number: 21, title: 't', url: 'u', state: 'MERGED', draft: false, review: null } });
    expect(reportEvents(report(repo()), report(merged))).toEqual([{ kind: 'pr_changed', repo: 'acme/api' }]);
    expect(reportEvents(report(repo()), report(repo(), repo({ name: 'new' })))).toEqual([]);
  });
});

describe('report events kept between reads', () => {
  it('keeps what changed as news across a read that changed nothing, and forgets it after a while', async () => {
    const { rememberReport, recentReportEvents } = await import('../../src/features/openspec/report-gather.js');
    const failing = repo({ failingChecks: ['unit'] });
    rememberReport('sc', 'x', report(repo()));
    expect(recentReportEvents('sc', 'x')).toEqual([]);
    rememberReport('sc', 'x', report(failing));
    expect(recentReportEvents('sc', 'x')).toEqual([{ kind: 'ci_changed', repo: 'acme/api' }]);
    rememberReport('sc', 'x', report(failing));
    expect(recentReportEvents('sc', 'x')).toEqual([{ kind: 'ci_changed', repo: 'acme/api' }]);
    expect(recentReportEvents('sc', 'x', Date.now() + 16 * 60_000)).toEqual([]);
    expect(recentReportEvents('other', 'x')).toEqual([]);
  });
});
