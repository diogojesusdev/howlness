import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
else if (args[1] === '-X' && args.includes('user/repos')) out([{ full_name: 'PRICE/price-commons', description: 'Shared code', private: true }, { full_name: 'me/dotfiles' }, { full_name: 'bad name/x y' }]);
else if (args.includes('search/repositories')) out({ items: [{ full_name: 'PRICE/price-api' }] });
else if (args[0] === 'pr' && args[1] === 'list') out([{ number: 3, title: 'Update pricing', url: 'https://ghe.example/PRICE/price-api/pull/3', state: 'OPEN', isDraft: false }]);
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

  it('lists open pull requests for the selected repository on its host', async () => {
    expect(await listPullRequests({ host: 'ghe.example', repo: 'PRICE/price-api' })).toMatchObject([{ number: 3, title: 'Update pricing' }]);
    expect(calls()).toContain('ghe.example pr list --repo ghe.example/PRICE/price-api --state open');
  });

  it('lists the account\'s recent repos when nothing is typed, skipping names that cannot be a repo', async () => {
    expect(await suggestRepos({ host: 'ghe.example', query: '' })).toEqual([
      { host: 'ghe.example', repo: 'PRICE/price-commons', description: 'Shared code', private: true },
      { host: 'ghe.example', repo: 'me/dotfiles' },
    ]);
  });

  it('searches by name, narrowed to the owner typed before the slash, and keeps typed text out of the query syntax', async () => {
    expect(await suggestRepos({ host: 'ghe.example', query: 'PRICE/pri' })).toEqual([{ host: 'ghe.example', repo: 'PRICE/price-api' }]);
    expect(calls()).toContain('q=pri in:name user:PRICE');
    await suggestRepos({ host: 'ghe.example', query: 'x stars:>5 org:evil' });
    expect(calls()).toContain('q=xstars5orgevil in:name');
    expect(await suggestRepos({ host: 'ghe.example', query: '///' })).toEqual([]);
  });

  it('asks every known host, and a host that fails only leaves a note', async () => {
    const hosts = new GitHubHosts({ get: () => ({ hosts: ['ghe.example', 'broken.example'] }), save: () => ({}) } as never);
    const result = await hosts.repos('');
    expect(result.repos.map((r) => `${r.host}/${r.repo}`)).toEqual(['ghe.example/PRICE/price-commons', 'ghe.example/me/dotfiles']);
    expect(result.note).toMatch(/^broken\.example: gh: HTTP 401/);
  });

  it('drops account names saved as hosts, passes --hostname, and interleaves hosts so none is cut off', async () => {
    const hosts = new GitHubHosts({ get: () => ({ hosts: ['ghe.example', 'octocat', 'Diogo-Jesus', 'other.example'] }), save: () => ({}) } as never);
    fs.writeFileSync(log, '');
    const result = await hosts.repos('PRICE/pri2');
    expect(calls()).not.toContain('octocat ');
    expect(calls()).not.toContain('Diogo-Jesus');
    expect(calls()).toContain('--hostname ghe.example');
    expect(calls()).toContain('--hostname other.example');
    expect(result.repos.map((r) => r.host)).toEqual(['ghe.example', 'other.example']);
  });

  it('asks only the host that was typed, and caches a clean answer', async () => {
    const hosts = new GitHubHosts({ get: () => ({ hosts: ['ghe.example', 'other.example'] }), save: () => ({}) } as never);
    fs.writeFileSync(log, '');
    await hosts.repos('PRICE/pri', 'ghe.example');
    await hosts.repos('PRICE/pri', 'ghe.example');
    const searches = calls().split('\n').filter((line) => line.includes('search/repositories'));
    expect(searches).toHaveLength(1);
    expect(searches[0]!.startsWith('ghe.example ')).toBe(true);
  });
});
