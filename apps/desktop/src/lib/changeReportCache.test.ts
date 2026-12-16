import { describe, expect, it } from 'vitest';
import type { ChangeReport } from '@howlness/protocol';
import { cachedChangeReport, rememberChangeReport } from './changeReportCache';

const report = (title: string) => ({ title }) as ChangeReport;

describe('changeReportCache', () => {
  it('returns the last report for the same scope and change, and nothing for others', () => {
    expect(cachedChangeReport('s1', 'c1')).toBeNull();
    rememberChangeReport('s1', 'c1', report('first'));
    expect(cachedChangeReport('s1', 'c1')?.title).toBe('first');
    expect(cachedChangeReport('s1', 'c2')).toBeNull();
    expect(cachedChangeReport('s2', 'c1')).toBeNull();
    expect(cachedChangeReport(null, 'c1')).toBeNull();
    expect(cachedChangeReport('s1', undefined)).toBeNull();
  });

  it('replaces the report when a fresher one arrives', () => {
    rememberChangeReport('s1', 'c3', report('old'));
    rememberChangeReport('s1', 'c3', report('new'));
    expect(cachedChangeReport('s1', 'c3')?.title).toBe('new');
  });
});
