import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('browser engine connection', () => {
  it('removes the launch credentials from the URL and keeps them for a refresh', async () => {
    const values = new Map<string, string>();
    const encoded = new URLSearchParams({ 'howlness-engine': JSON.stringify({ port: 4321, token: 'secret', controlPort: 5678 }) });
    const replaceState = vi.fn();
    vi.stubGlobal('window', {
      location: { hash: `#${encoded}`, pathname: '/', search: '' },
      sessionStorage: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) },
      history: { replaceState },
    });
    const boot = await import('./boot');
    expect(await boot.engineInfo()).toEqual({ port: 4321, token: 'secret', controlPort: 5678 });
    expect(replaceState).toHaveBeenCalledWith(null, '', '/');
    vi.resetModules();
    window.location.hash = '';
    expect(await (await import('./boot')).engineInfo()).toEqual({ port: 4321, token: 'secret', controlPort: 5678 });
  });

  it('rejects invalid launch credentials', async () => {
    vi.stubGlobal('window', {
      location: { hash: `#${new URLSearchParams({ 'howlness-engine': '{"port":0,"token":"secret"}' })}` },
      sessionStorage: { getItem: () => null },
    });
    await expect((await import('./boot')).engineInfo()).rejects.toThrow('Invalid browser connection');
  });
});
