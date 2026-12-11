import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from './api';

afterEach(() => vi.restoreAllMocks());

describe('cached workspace reads', () => {
  it('shares pending reads and reuses fresh results independently for each workspace', async () => {
    const api = new ApiClient();
    let finish!: (value: { repos: string[] }) => void;
    const request = vi.spyOn(api, 'request').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const first = api.cachedGet<{ repos: string[] }>('/api/scopes/a/git');
    const second = api.cachedGet<{ repos: string[] }>('/api/scopes/a/git');
    expect(request).toHaveBeenCalledTimes(1);
    finish({ repos: ['a'] });
    const value = await first;
    value.repos.push('local edit');
    expect(await second).toEqual({ repos: ['a'] });
    expect(await api.cachedGet('/api/scopes/a/git')).toEqual({ repos: ['a'] });
    request.mockResolvedValue({ repos: ['b'] });
    expect(await api.cachedGet('/api/scopes/b/git')).toEqual({ repos: ['b'] });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('starts the freshness window after a slow read completes and refreshes at expiry', async () => {
    const api = new ApiClient();
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    let finish!: (value: number) => void;
    const request = vi.spyOn(api, 'request').mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValue(2);
    const first = api.cachedGet('/checks', 8000);
    now = 20_000;
    finish(1);
    expect(await first).toBe(1);
    now = 27_999;
    expect(await api.cachedGet('/checks', 8000)).toBe(1);
    now = 28_000;
    expect(await api.cachedGet('/checks', 8000)).toBe(2);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not cache failures', async () => {
    const api = new ApiClient();
    const request = vi.spyOn(api, 'request').mockRejectedValueOnce(new Error('offline')).mockResolvedValue('fresh');
    await expect(api.cachedGet('/checks')).rejects.toThrow('offline');
    expect(await api.cachedGet('/checks')).toBe('fresh');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('invalidates only the changed workspace and cannot restore an invalidated pending read', async () => {
    const api = new ApiClient();
    let finish!: (value: string) => void;
    const request = vi.spyOn(api, 'request').mockResolvedValue('b');
    await api.cachedGet('/api/scopes/b/git');
    request.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValue('new');
    const old = api.cachedGet('/api/scopes/a/git');
    api.invalidateReads('/api/scopes/a/');
    expect(await api.cachedGet('/api/scopes/a/git')).toBe('new');
    finish('old');
    expect(await old).toBe('old');
    expect(await api.cachedGet('/api/scopes/a/git')).toBe('new');
    expect(await api.cachedGet('/api/scopes/b/git')).toBe('b');
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('a manual fresh read bypasses the cache', async () => {
    const api = new ApiClient();
    const request = vi.spyOn(api, 'request').mockResolvedValueOnce('old').mockResolvedValue('fresh');
    await api.cachedGet('/git');
    expect(await api.get('/git')).toBe('fresh');
    expect(await api.cachedGet('/git')).toBe('fresh');
    expect(request).toHaveBeenCalledTimes(3);
  });

  it.each(['post', 'put', 'del'] as const)('%s clears reads before and after a mutation', async (method) => {
    const api = new ApiClient();
    let finish!: (value: unknown) => void;
    const request = vi.spyOn(api, 'request').mockResolvedValue('old');
    await api.cachedGet('/git');
    request.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; })).mockResolvedValue('during');
    const write = api[method]('/change');
    expect(await api.cachedGet('/git')).toBe('during');
    finish({});
    await write;
    request.mockResolvedValue('after');
    expect(await api.cachedGet('/git')).toBe('after');
    expect(request).toHaveBeenCalledTimes(4);
  });
});
