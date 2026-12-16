import { describe, expect, it } from 'vitest';
import type { CopilotQuota } from '@howlness/protocol';
import { quotaMeter, quotaResetDate } from './copilotQuota';

const quota = (patch: Partial<CopilotQuota> = {}): CopilotQuota => ({
  percentLeft: 73, unlimited: false, used: 40_500, total: 150_000, resetsAt: '2027-01-01', fetchedAt: '2026-12-16T11:00:00Z', ...patch,
});

describe('quotaMeter', () => {
  it('shows the share left with the exact figures and the reset date', () => {
    const meter = quotaMeter(quota());
    expect(meter).toMatchObject({ percent: 73, tone: 'ok' });
    expect(meter?.title).toBe('Copilot monthly quota: 73% left. 40,500 of 150,000 used. Resets 1 Jan 2027');
  });

  it('turns warning and then danger as the quota runs low', () => {
    expect(quotaMeter(quota({ percentLeft: 25 }))?.tone).toBe('warn');
    expect(quotaMeter(quota({ percentLeft: 10 }))?.tone).toBe('danger');
    expect(quotaMeter(quota({ percentLeft: 0 }))).toMatchObject({ percent: 0, tone: 'danger' });
  });

  it('shows nothing without a figure or on an unlimited plan', () => {
    expect(quotaMeter(null)).toBeNull();
    expect(quotaMeter(undefined)).toBeNull();
    expect(quotaMeter(quota({ unlimited: true, percentLeft: null }))).toBeNull();
    expect(quotaMeter(quota({ percentLeft: null }))).toBeNull();
  });

  it('leaves out what GitHub did not say', () => {
    expect(quotaMeter(quota({ used: null, total: null, resetsAt: null }))?.title).toBe('Copilot monthly quota: 73% left');
  });
});

describe('quotaResetDate', () => {
  it('reads a plain date and a timestamp, and rejects anything else', () => {
    expect(quotaResetDate('2027-01-01')).toBe('1 Jan 2027');
    expect(quotaResetDate('2027-02-03T00:00:00.000Z')).toBe('3 Feb 2027');
    expect(quotaResetDate('soon')).toBeNull();
    expect(quotaResetDate(null)).toBeNull();
  });
});
