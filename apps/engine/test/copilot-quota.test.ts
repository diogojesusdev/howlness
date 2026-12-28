import { describe, expect, it, vi } from 'vitest';
import type { CopilotQuota } from '@howlness/protocol';
import { CopilotQuotaMeter, parseQuota } from '../src/copilot/quota.js';

/** The shape GitHub's `copilot_internal/user` answers with (token-based billing; unrelated fields left out). */
const user = (premium: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  copilot_plan: 'business',
  quota_reset_date: '2027-01-01',
  quota_snapshots: {
    chat: { unlimited: true, percent_remaining: 100, entitlement: 0, remaining: 0 },
    premium_interactions: premium,
  },
  ...extra,
});

const NOW = new Date('2026-12-16T11:00:00Z');

describe('parseQuota', () => {
  it('reads the premium snapshot of a token-billed account', () => {
    const quota = parseQuota(user({ unlimited: false, percent_remaining: 7.9, entitlement: 150000, remaining: 11912, credits_used: 138087 }), NOW);
    expect(quota).toEqual({ percentLeft: 7.9, unlimited: false, used: 138087, total: 150000, resetsAt: '2027-01-01', fetchedAt: NOW.toISOString() });
  });

  it('works out used and the share from the counts when GitHub gives only those', () => {
    const quota = parseQuota(user({ unlimited: false, entitlement: 300, quota_remaining: 75 }), NOW);
    expect(quota).toMatchObject({ percentLeft: 25, used: 225, total: 300 });
  });

  it('prefers the exact UTC reset stamp', () => {
    const quota = parseQuota(user({ unlimited: false, percent_remaining: 50 }, { quota_reset_date_utc: '2027-01-01T00:00:00.000Z' }), NOW);
    expect(quota?.resetsAt).toBe('2027-01-01T00:00:00.000Z');
  });

  it('clamps the share and reports an unlimited plan without figures', () => {
    expect(parseQuota(user({ percent_remaining: -4 }), NOW)?.percentLeft).toBe(0);
    expect(parseQuota(user({ percent_remaining: 140 }), NOW)?.percentLeft).toBe(100);
    expect(parseQuota(user({ unlimited: true, percent_remaining: 100, entitlement: 0 }), NOW)).toMatchObject({ unlimited: true, percentLeft: null, used: null, total: null });
  });

  it('gives nothing for a body without a usable premium snapshot', () => {
    for (const body of [null, 'x', {}, { quota_snapshots: {} }, user({}), user({ unlimited: false, entitlement: 0 }), { quota_snapshots: { premium_interactions: 'x' } }]) {
      expect(parseQuota(body, NOW)).toBeNull();
    }
  });
});

describe('CopilotQuotaMeter', () => {
  const body = user({ unlimited: false, percent_remaining: 40, entitlement: 100, remaining: 40, credits_used: 60 });

  it('reads once, pushes the change and serves the cache', async () => {
    const fetchUser = vi.fn(async () => body);
    const seen: Array<CopilotQuota | null> = [];
    const meter = new CopilotQuotaMeter({ host: () => 'https://acme.ghe.com/', onChange: (quota) => seen.push(quota), fetchUser });
    await meter.refresh();
    expect(fetchUser).toHaveBeenCalledWith('acme.ghe.com');
    expect(meter.cached()).toMatchObject({ percentLeft: 40 });
    expect(seen).toHaveLength(1);
    await meter.refresh();
    expect(seen).toHaveLength(1);
  });

  it('keeps the last figure when a read fails, and never throws', async () => {
    let fail = false;
    const meter = new CopilotQuotaMeter({ host: () => 'github.com', onChange: () => undefined, fetchUser: async () => { if (fail) throw new Error('offline'); return body; } });
    await meter.refresh();
    fail = true;
    await expect(meter.refresh()).resolves.toBeUndefined();
    expect(meter.cached()).toMatchObject({ percentLeft: 40 });
  });

  it('drops the figure when nobody is signed in or the answer has no quota', async () => {
    let signedIn: string | null = 'github.com';
    let answer: unknown = body;
    const seen: Array<CopilotQuota | null> = [];
    const meter = new CopilotQuotaMeter({ host: () => signedIn, onChange: (quota) => seen.push(quota), fetchUser: async () => answer });
    await meter.refresh();
    answer = {};
    await meter.refresh();
    expect(meter.cached()).toBeNull();
    answer = body;
    await meter.refresh();
    signedIn = null;
    await meter.refresh();
    expect(meter.cached()).toBeNull();
    expect(seen.map((quota) => quota?.percentLeft ?? null)).toEqual([40, null, 40, null]);
  });

  it('reads at once when the signed-in host changes, and drops a figure that belongs to a host left meanwhile', async () => {
    let clock = 1_000_000;
    let host: string | null = 'github.com';
    const answers: Record<string, unknown> = { 'github.com': body, 'acme.ghe.com': user({ unlimited: false, percent_remaining: 10, entitlement: 100, remaining: 10 }) };
    const seen: Array<CopilotQuota | null> = [];
    const meter = new CopilotQuotaMeter({ host: () => host, onChange: (quota) => seen.push(quota), fetchUser: async (target) => answers[target], now: () => clock, ttlMs: 300_000, minGapMs: 20_000 });
    meter.touch();
    await meter.refresh();
    expect(meter.cached()).toMatchObject({ percentLeft: 40 });
    // A minute later, well inside the cache's life: signed in to another account.
    clock += 60_000;
    host = 'https://acme.ghe.com/';
    meter.touch();
    expect(meter.cached()).toBeNull();
    await meter.refresh();
    expect(meter.cached()).toMatchObject({ percentLeft: 10 });
    // Signed out: nothing stays on screen for the account that left.
    host = null;
    meter.touch();
    expect(meter.cached()).toBeNull();
    expect(seen.map((quota) => quota?.percentLeft ?? null)).toEqual([40, null, 10, null]);
  });

  it('tries again after a moment when the first read failed, not only when the cache would be old', async () => {
    let clock = 1_000_000;
    let fail = true;
    const fetchUser = vi.fn(async () => { if (fail) throw new Error('offline'); return body; });
    const meter = new CopilotQuotaMeter({ host: () => 'github.com', onChange: () => undefined, fetchUser, now: () => clock, ttlMs: 300_000, minGapMs: 20_000 });
    meter.touch();
    await meter.refresh();
    expect(meter.cached()).toBeNull();
    clock += 5_000;
    meter.touch();
    expect(fetchUser).toHaveBeenCalledTimes(1);
    fail = false;
    clock += 20_000;
    meter.touch();
    await vi.waitFor(() => expect(fetchUser).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(meter.cached()).toMatchObject({ percentLeft: 40 }));
  });

  it('discards a read that finished for a host the user has since left, and reads the new one', async () => {
    let host: string | null = 'github.com';
    let release: (value: unknown) => void = () => undefined;
    const fetchUser = vi.fn((target: string) => (target === 'github.com'
      ? new Promise<unknown>((resolve) => { release = resolve; })
      : Promise.resolve(user({ unlimited: false, percent_remaining: 10, entitlement: 100, remaining: 10 }))));
    const meter = new CopilotQuotaMeter({ host: () => host, onChange: () => undefined, fetchUser });
    const slow = meter.refresh();
    host = 'acme.ghe.com';
    meter.touch();
    release(body);
    await slow;
    await vi.waitFor(() => expect(meter.cached()).toMatchObject({ percentLeft: 10 }));
    expect(fetchUser).toHaveBeenCalledWith('acme.ghe.com');
  });

  it('reads again only when the cache is old, or a turn ended a while after the last read', async () => {
    let clock = 1_000_000;
    const fetchUser = vi.fn(async () => body);
    const meter = new CopilotQuotaMeter({ host: () => 'github.com', onChange: () => undefined, fetchUser, now: () => clock, ttlMs: 300_000, minGapMs: 20_000 });
    meter.touch();
    await meter.refresh();
    expect(fetchUser).toHaveBeenCalledTimes(1);
    clock += 60_000;
    meter.touch();
    expect(fetchUser).toHaveBeenCalledTimes(1);
    meter.afterTurn();
    await meter.refresh();
    expect(fetchUser).toHaveBeenCalledTimes(2);
    clock += 5_000;
    meter.afterTurn();
    expect(fetchUser).toHaveBeenCalledTimes(2);
    clock += 301_000;
    meter.touch();
    await meter.refresh();
    expect(fetchUser).toHaveBeenCalledTimes(3);
  });
});
