import { beforeEach, describe, expect, it } from 'vitest';
import { fetchOriginThrottled, resetOriginFetches } from '../src/git.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('throttled origin fetch', () => {
  beforeEach(() => resetOriginFetches());

  it('fetches on the first background ask, skips within the interval, and fetches again after it', async () => {
    let now = 1_000;
    const calls: string[] = [];
    const options = { intervalMs: 1_000, nowMs: () => now, fetch: async (dir: string) => { calls.push(dir); } };
    await fetchOriginThrottled('C:/repo/a', options);
    await tick();
    expect(calls).toHaveLength(1);
    now += 999;
    await fetchOriginThrottled('C:/repo/a', options);
    await tick();
    expect(calls).toHaveLength(1);
    now += 1;
    await fetchOriginThrottled('C:/repo/a', options);
    await tick();
    expect(calls).toHaveLength(2);
  });

  it('throttles per folder', async () => {
    let now = 0;
    const calls: string[] = [];
    const options = { intervalMs: 1_000, nowMs: () => now, fetch: async (dir: string) => { calls.push(dir); } };
    await fetchOriginThrottled('C:/repo/a', options);
    await fetchOriginThrottled('C:/repo/b', options);
    await tick();
    expect(calls).toHaveLength(2);
  });

  it('waits for an explicit fresh ask, and bypasses the interval for it', async () => {
    let now = 0;
    const calls: string[] = [];
    let release: (() => void) | null = null;
    const fetch = () => {
      calls.push('x');
      return new Promise<void>((resolve) => { release = resolve; });
    };
    let settled = false;
    const first = fetchOriginThrottled('C:/repo', { now: true, intervalMs: 1_000, nowMs: () => now, fetch }).then(() => { settled = true; });
    expect(calls).toHaveLength(1);
    expect(settled).toBe(false);
    release!();
    await first;
    expect(settled).toBe(true);
    // A background ask inside the interval does not fetch; a fresh ask does.
    await fetchOriginThrottled('C:/repo', { intervalMs: 1_000, nowMs: () => now, fetch });
    expect(calls).toHaveLength(1);
    const second = fetchOriginThrottled('C:/repo', { now: true, intervalMs: 1_000, nowMs: () => now, fetch });
    expect(calls).toHaveLength(2);
    release!();
    await second;
  });

  it('never stacks fetches: parallel asks share the one in flight', async () => {
    let starts = 0;
    let release: (() => void) | null = null;
    const fetch = () => {
      starts += 1;
      return new Promise<void>((resolve) => { release = resolve; });
    };
    const options = { now: true, intervalMs: 0, nowMs: () => 10_000, fetch };
    let first = false;
    let second = false;
    const a = fetchOriginThrottled('C:/repo', options).then(() => { first = true; });
    const b = fetchOriginThrottled('C:/repo', options).then(() => { second = true; });
    // A background ask while the fetch is in flight starts nothing and returns at once.
    await fetchOriginThrottled('C:/repo', { intervalMs: 0, nowMs: () => 20_000, fetch });
    expect(starts).toBe(1);
    expect(first).toBe(false);
    expect(second).toBe(false);
    release!();
    await Promise.all([a, b]);
    expect(first).toBe(true);
    expect(second).toBe(true);
  });

  it('counts a failed attempt too, so a broken remote is not hammered', async () => {
    let now = 0;
    let calls = 0;
    const fetch = () => {
      calls += 1;
      return Promise.reject(new Error('network down'));
    };
    const options = { intervalMs: 1_000, nowMs: () => now, fetch };
    await expect(fetchOriginThrottled('C:/repo', { ...options, now: true })).resolves.toBeUndefined();
    await tick();
    expect(calls).toBe(1);
    await fetchOriginThrottled('C:/repo', options);
    await tick();
    expect(calls).toBe(1);
    now += 1_000;
    await fetchOriginThrottled('C:/repo', options);
    await tick();
    expect(calls).toBe(2);
  });

  it('resolves without throwing on a folder with no origin or no repository at all', async () => {
    await expect(fetchOriginThrottled('C:/this/folder/does/not/exist', { now: true })).resolves.toBeUndefined();
  });
});
