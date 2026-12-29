import { describe, expect, it } from 'vitest';
import type { ChangeReport, ReportRepo } from '@howlness/protocol';
import { statusCard } from './statusCard';

const repo: ReportRepo = {
  name: 'app', self: false, host: 'github.com', repo: 'org/app', branch: 'demo', current: 'demo',
  pr: { number: 2, state: 'OPEN', title: 'Demo', url: '', draft: false, review: null, requiredApprovals: 1, requiredApprovalsKnown: true, approvals: 0 },
  local: null, comments: null, failingChecks: [], pendingChecks: 0, flags: [],
};
const report: ChangeReport = {
  change: 'demo', title: 'Demo', readAt: '2026-12-29', step: 'Apply', label: 'Apply', tasks: null, openSections: [],
  review: null, sessions: { running: 0, waiting: 0, total: 0 }, repos: [repo], flags: [], headline: { tone: 'ok', text: '' },
};

describe('status card', () => {
  it('distinguishes no check data from a pass and preserves the report order', () => {
    const input = { ...report, repos: [repo, { ...repo, self: true, name: 'store', passingChecks: 2 }] };
    const { rows, gaps } = statusCard(input);
    expect(rows.map((row) => row.repo.name)).toEqual(['store', 'app']);
    expect(input.repos[0]?.name).toBe('app');
    expect(rows[0]?.facts).toContain('Checks passed');
    expect(rows[1]?.facts).toBe('Checks unavailable · 0 of 1 approval');
    expect(gaps).toContain('app · Comments unavailable');
  });

  it('keeps Specs before its PR and leads with a failure over a warning', () => {
    const { rows, attention } = statusCard({
      ...report, specs: { ...repo, self: true, name: 'specs', pr: null, changeFiles: 0 },
      flags: [{ tone: 'warn', text: 'Stale' }],
      repos: [{ ...repo, failingChecks: ['unit', 'lint'], flags: [{ tone: 'bad', text: 'CI failing' }] }],
    });
    expect(rows[0]?.repo.name).toBe('specs');
    expect(rows[1]?.facts).toContain('2 failed checks');
    expect(rows[1]?.details).toContain('Failed checks · unit, lint');
    expect(attention?.text).toBe('app · CI failing');
  });
});
