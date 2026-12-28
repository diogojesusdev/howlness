import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GitHubHosts } from '../src/hosts.js';
import { listHosts, listPullRequests, suggestRepos } from '../src/github.js';
import { tempDir } from './helpers/tmp.js';

/** A gh that records what it was asked and answers like the REST API: GH_HOST says which host it speaks for. */
const FAKE_GH = `
import fs from 'node:fs';
const args = process.argv.slice(2);
const host = process.env.GH_HOST || 'github.com';
fs.appendFileSync(process.env.FAKE_GH_LOG, host + ' ' + args.join(' ') + '\\n');
const out = (value) => process.stdout.write(JSON.stringify(value));
if (args[0] === '--version') process.stdout.write('gh version 2 (fake)\\n');
else if (args[0] === 'auth') process.stderr.write('ghe.example\\n  ✓ Logged in to ghe.example account octocat (keyring)\\n  - Active account: true\\n');
else if (host === 'broken.example') { process.stderr.write('gh: HTTP 401\\n'); process.exit(1); }
else if (host === 'limited.example' && args.includes('search/repositories')) { process.stderr.write('gh: API rate limit exceeded for user ID 1. If you reach out to GitHub Support for help, please include the request ID X (HTTP 403)\\n'); process.exit(1); }
else if (args[1] === 'rate_limit') out({ resources: { search: { remaining: 0, reset: Math.floor(Date.now() / 1000) + 40 }, core: { remaining: 4000, reset: 0 } } });
else if (args[1] === '-X' && args.includes('user/repos')) out([{ full_name: 'ACME/acme-commons', description: 'Shared code', private: true }, { full_name: 'me/dotfiles' }, { full_name: 'bad name/x y' }]);
else if (args.includes('search/repositories')) out({ items: [{ full_name: 'ACME/acme-api' }] });
else if (args[0] === 'pr' && args[1] === 'list') out([{ number: 3, title: 'Update acme', url: 'https://ghe.example/ACME/acme-api/pull/3', state: 'OPEN', isDraft: false, author: { login: 'octocat', name: 'Mona Lisa' } }]);
else { process.stderr.write('fake gh: unsupported ' + args.join(' ')); process.exit(1); }
`;

describe('repo suggestions for the Add form', () => {
  let root = '';
  let log = '';
  const saved = { stub: process.env.HOWLNESS_GH_STUB, log: process.env.FAKE_GH_LOG };

  beforeAll(() => {
    root = tempDir('repo-suggest');
    log = path.join(root, 'calls.log');
    fs.writeFileSync(path.join(root, 'fake-gh.mjs'), FAKE_GH);
    process.env.HOWLNESS_GH_STUB = path.join(root, 'fake-gh.mjs');
    process.env.FAKE_GH_LOG = log;
  });
  afterAll(() => {
    if (saved.stub === undefined) delete process.env.HOWLNESS_GH_STUB; else process.env.HOWLNESS_GH_STUB = saved.stub;
    if (saved.log === undefined) delete process.env.FAKE_GH_LOG; else process.env.FAKE_GH_LOG = saved.log;
  });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');

  it('reads the hosts gh is signed in to, not the user names', async () => {
    expect(await listHosts()).toEqual(['ghe.example']);
  });

  it('lists open pull requests for the selected repository on its host, with who opened each', async () => {
    expect(await listPullRequests({ host: 'ghe.example', repo: 'ACME/acme-api' }))
      .toMatchObject([{ number: 3, title: 'Update acme', author: { login: 'octocat', name: 'Mona Lisa' } }]);
    expect(calls()).toContain('ghe.example pr list --repo ghe.example/ACME/acme-api --state open');
    // The author (and with it the profile name) is asked for: the pick list shows a person, not a login.
    expect(calls()).toMatch(/--json number,title,url,isDraft,state,author,headRefName,baseRefName/);
  });

  it('lists the account\'s recent repos when nothing is typed, skipping names that cannot be a repo', async () => {
    expect(await suggestRepos({ host: 'ghe.example', query: '' })).toEqual([
      { host: 'ghe.example', repo: 'ACME/acme-commons', description: 'Shared code', private: true },
      { host: 'ghe.example', repo: 'me/dotfiles' },
    ]);
  });

  it('searches by name, narrowed to the owner typed before the slash, and keeps typed text out of the query syntax', async () => {
    expect(await suggestRepos({ host: 'ghe.example', query: 'ACME/acm' })).toEqual([{ host: 'ghe.example', repo: 'ACME/acme-api' }]);
    expect(calls()).toContain('q=acm in:name user:ACME');
    await suggestRepos({ host: 'ghe.example', query: 'x stars:>5 org:evil' });
    expect(calls()).toContain('q=xstars5orgevil in:name');
    expect(await suggestRepos({ host: 'ghe.example', query: '///' })).toEqual([]);
  });

  it('asks every known host, and a host that fails only leaves a note', async () => {
    const hosts = new GitHubHosts({ get: () => ({ hosts: ['ghe.example', 'broken.example'] }), save: () => ({}) } as never);
    const result = await hosts.repos('');
    expect(result.repos.map((r) => `${r.host}/${r.repo}`)).toEqual(['ghe.example/ACME/acme-commons', 'ghe.example/me/dotfiles']);
    expect(result.note).toMatch(/^broken\.example: gh: HTTP 401/);
  });

  it('drops account names saved as hosts, passes --hostname, and interleaves hosts so none is cut off', async () => {
    const hosts = new GitHubHosts({ get: () => ({ hosts: ['ghe.example', 'octocat', 'Ada-Lovelace', 'other.example'] }), save: () => ({}) } as never);
    fs.writeFileSync(log, '');
    const result = await hosts.repos('ACME/acm2');
    expect(calls()).not.toContain('octocat ');
    expect(calls()).not.toContain('Ada-Lovelace');
    expect(calls()).toContain('--hostname ghe.example');
    expect(calls()).toContain('--hostname other.example');
    expect(result.repos.map((r) => r.host)).toEqual(['ghe.example', 'other.example']);
  });

  it('asks only the host that was typed, and caches a clean answer', async () => {
    const hosts = new GitHubHosts({ get: () => ({ hosts: ['ghe.example', 'other.example'] }), save: () => ({}) } as never);
    fs.writeFileSync(log, '');
    await hosts.repos('ACME/acm', 'ghe.example');
    await hosts.repos('ACME/acm', 'ghe.example');
    const searches = calls().split('\n').filter((line) => line.includes('search/repositories'));
    expect(searches).toHaveLength(1);
    expect(searches[0]!.startsWith('ghe.example ')).toBe(true);
  });

  const searchesOf = (host: string) => calls().split('\n').filter((line) => line.startsWith(`${host} `) && line.includes('search/repositories'));
  const withHosts = (...names: string[]) => new GitHubHosts({ get: () => ({ hosts: names }), save: () => ({}) } as never);

  it('keeps the other hosts\' repos when one is rate limited, and says so in one short line', async () => {
    const hosts = withHosts('limited.example', 'ghe.example');
    fs.writeFileSync(log, '');
    const result = await hosts.repos('ACME/acm1');
    expect(result.repos).toEqual([{ host: 'ghe.example', repo: 'ACME/acme-api' }]);
    expect(result.note).toMatch(/^limited\.example: rate limited, try again in about (3\d|40) s$/);
    expect(result.note).not.toMatch(/user ID|HTTP/);
  });

  it('does not ask a rate limited host again until its allowance is back, yet still asks the others', async () => {
    const hosts = withHosts('limited.example', 'ghe.example');
    fs.writeFileSync(log, '');
    await hosts.repos('ACME/acm3');
    const second = await hosts.repos('ACME/acm4');
    expect(searchesOf('limited.example')).toHaveLength(1);
    expect(searchesOf('ghe.example')).toHaveLength(2);
    expect(second.note).toMatch(/^limited\.example: rate limited/);
    // The recent list is another allowance: it is still asked while search is limited.
    expect((await hosts.repos('')).repos.filter((repo) => repo.host === 'limited.example')).toHaveLength(2);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 45_000);
      await hosts.repos('ACME/acm5');
      expect(searchesOf('limited.example')).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks once for identical lookups in flight, and reuses a host\'s answer when the host set changes', async () => {
    const hosts = withHosts('ghe.example', 'other.example');
    fs.writeFileSync(log, '');
    await Promise.all([hosts.repos('ACME/acm6'), hosts.repos('ACME/acm6')]);
    expect(searchesOf('ghe.example')).toHaveLength(1);
    expect(searchesOf('other.example')).toHaveLength(1);
    await hosts.repos('acme/ACM6', 'ghe.example');
    expect(searchesOf('ghe.example')).toHaveLength(1);
  });

  it('remembers another failure only for a moment', async () => {
    const hosts = withHosts('broken.example');
    fs.writeFileSync(log, '');
    await hosts.repos('ACME/acm7');
    await hosts.repos('ACME/acm7');
    expect(calls().split('\n').filter((line) => line.includes('search/repositories'))).toHaveLength(1);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + 6_000);
      await hosts.repos('ACME/acm7');
      expect(calls().split('\n').filter((line) => line.includes('search/repositories'))).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
