import { describe, expect, it } from 'vitest';
import { HOWLNESS_REPO } from '@howlness/protocol';
import { parseRelease, releaseService, releaseVersion, ReleaseError } from '../src/releases.js';

const releaseJson = (version = '0.1.252', body = "## What's new\n- A thing") => ({
  tag_name: `v${version}`,
  name: `howlness v${version}`,
  body,
  html_url: `https://github.com/${HOWLNESS_REPO}/releases/tag/v${version}`,
  published_at: '2026-12-19T16:41:42Z',
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeFetch(handler: (url: string) => Response | Promise<Response>) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    return handler(url);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe('releaseVersion', () => {
  it('accepts x.y.z with or without the leading v, and refuses everything else before it reaches a URL', () => {
    expect(releaseVersion('0.1.252')).toBe('0.1.252');
    expect(releaseVersion(' v0.1.252 ')).toBe('0.1.252');
    for (const bad of ['', null, '1.2', 'latest', '../tags', '0.1.252/../../x']) {
      expect(() => releaseVersion(bad)).toThrow(ReleaseError);
    }
  });
});

describe('parseRelease', () => {
  it('reads the release fields the dialog shows', () => {
    expect(parseRelease(releaseJson())).toEqual({
      version: '0.1.252',
      tag: 'v0.1.252',
      name: 'howlness v0.1.252',
      notes: "## What's new\n- A thing",
      url: `https://github.com/${HOWLNESS_REPO}/releases/tag/v0.1.252`,
      publishedAt: '2026-12-19T16:41:42Z',
    });
  });

  it('fills a missing title, url or date and refuses anything that is not a release', () => {
    const plain = parseRelease({ tag_name: 'v0.1.248', body: '' });
    expect(plain).toEqual({
      version: '0.1.248',
      tag: 'v0.1.248',
      name: 'howlness v0.1.248',
      notes: '',
      url: `https://github.com/${HOWLNESS_REPO}/releases/tag/v0.1.248`,
      publishedAt: null,
    });
    expect(parseRelease(null)).toBeNull();
    expect(parseRelease({ tag_name: 'latest' })).toBeNull();
    expect(parseRelease({ name: 'no tag' })).toBeNull();
  });
});

describe('the release service', () => {
  it('reads the latest release from the public GitHub API with howlness as the user agent, cached for the TTL', async () => {
    let clock = 0;
    const { fetchImpl, calls } = fakeFetch(() => json(releaseJson()));
    const service = releaseService({ fetch: fetchImpl, now: () => clock, latestTtlMs: 1000 });

    const first = await service.latest();
    expect(first.version).toBe('0.1.252');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`https://api.github.com/repos/${HOWLNESS_REPO}/releases/latest`);
    expect(calls[0]!.headers['user-agent']).toBe('howlness');

    await service.latest();
    expect(calls).toHaveLength(1);
    clock = 1500;
    await service.latest();
    expect(calls).toHaveLength(2);
  });

  it('reads one version\'s notes by tag, caches them, and reuses the latest release already read', async () => {
    const { fetchImpl, calls } = fakeFetch((url) => {
      if (url.endsWith('/releases/latest')) return json(releaseJson('0.1.252'));
      if (url.endsWith('/releases/tags/v0.1.248')) return json(releaseJson('0.1.248', 'Older notes'));
      return json({ message: 'Not Found' }, 404);
    });
    const service = releaseService({ fetch: fetchImpl, now: () => 0 });

    await service.latest();
    expect((await service.notes('0.1.252')).notes).toBe("## What's new\n- A thing");
    expect(calls).toHaveLength(1);

    const older = await service.notes('v0.1.248');
    expect(older).toMatchObject({ version: '0.1.248', tag: 'v0.1.248', notes: 'Older notes' });
    expect(calls.map((call) => call.url)).toEqual([
      `https://api.github.com/repos/${HOWLNESS_REPO}/releases/latest`,
      `https://api.github.com/repos/${HOWLNESS_REPO}/releases/tags/v0.1.248`,
    ]);
    expect(await service.notes('0.1.248')).toBe(older);
    expect(calls).toHaveLength(2);
  });

  it('shares one request between concurrent readers', async () => {
    let release: (response: Response) => void = () => {};
    const gate = new Promise<Response>((resolve) => { release = resolve; });
    const { fetchImpl, calls } = fakeFetch(() => gate);
    const service = releaseService({ fetch: fetchImpl });

    const first = service.latest();
    const second = service.latest();
    release(json(releaseJson()));
    expect((await first).version).toBe('0.1.252');
    expect((await second).version).toBe('0.1.252');
    expect(calls).toHaveLength(1);
  });

  it('validates the version before fetching and says what went wrong for missing, rate-limited or malformed answers', async () => {
    const none = fakeFetch(() => json({}, 200));
    await expect(releaseService({ fetch: none.fetchImpl }).notes(undefined)).rejects.toMatchObject({ status: 400 });
    expect(none.calls).toHaveLength(0);

    const missing = releaseService({ fetch: fakeFetch(() => json({ message: 'Not Found' }, 404)).fetchImpl });
    await expect(missing.notes('9.9.9')).rejects.toMatchObject({ status: 404, message: 'Release notes for v9.9.9 are not on GitHub yet.' });

    const limited = releaseService({ fetch: fakeFetch(() => json({ message: 'rate limit' }, 403)).fetchImpl });
    await expect(limited.notes('0.1.252')).rejects.toMatchObject({ status: 429, message: expect.stringMatching(/rate-limiting/i) });

    const broken = releaseService({ fetch: fakeFetch(() => new Response('not json', { status: 200 })).fetchImpl });
    await expect(broken.notes('0.1.252')).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/not JSON/i) });

    const wrong = releaseService({ fetch: fakeFetch(() => json({ tag_name: 'not-a-version' })).fetchImpl });
    await expect(wrong.notes('0.1.252')).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/not a release/i) });

    const offline = releaseService({ fetch: fakeFetch(() => { throw new Error('getaddrinfo ENOTFOUND'); }).fetchImpl });
    await expect(offline.latest()).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/Could not reach GitHub/i) });

    const status = releaseService({ fetch: fakeFetch(() => json({ message: 'boom' }, 500)).fetchImpl });
    await expect(status.latest()).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/returned 500/) });
  });

  it('says when GitHub has no published release at all', async () => {
    const service = releaseService({ fetch: fakeFetch(() => json({ message: 'Not Found' }, 404)).fetchImpl });
    await expect(service.latest()).rejects.toMatchObject({ status: 404, message: expect.stringMatching(/no published release/i) });
  });
});
