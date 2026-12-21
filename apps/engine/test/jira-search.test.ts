import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GitHubHosts } from '../src/hosts.js';
import { searchPullRequestsByKey, toJiraPrHits } from '../src/github.js';
import { tempDir } from './helpers/tmp.js';

/** A gh that records what it was asked and answers like GitHub's issue search: GH_HOST says which host it speaks for. */
const FAKE_GH = `
import fs from 'node:fs';
const args = process.argv.slice(2);
const host = process.env.GH_HOST || 'github.com';
fs.appendFileSync(process.env.FAKE_GH_LOG, host + ' ' + args.join(' ') + '\\n');
const out = (value) => process.stdout.write(JSON.stringify(value));
const q = (args.find((arg) => arg.startsWith('q=')) ?? '').slice(2);
const item = (repo, number, extra = {}) => ({ number, title: 'PR ' + number, html_url: 'https://' + host + '/' + repo + '/pull/' + number, state: 'open', draft: false, repository_url: 'https://' + host + '/api/v3/repos/' + repo, pull_request: { merged_at: null }, ...extra });
if (args[0] === '--version') process.stdout.write('gh version 2 (fake)\\n');
else if (args[0] === 'auth') {
  if (process.env.FAKE_GH_NO_HOSTS) process.stderr.write('You are not logged into any GitHub hosts.\\n');
  else process.stderr.write('  ✓ Logged in to ghe.example account octocat (keyring)\\n');
}
else if (host === 'broken.example') { process.stderr.write('gh: HTTP 401\\n'); process.exit(1); }
else if (args[0] === 'api' && args.includes('search/issues')) {
  if (q.includes('in:title,body')) out({ items: [item('ACME/widgets', 5), item('ACME/draft', 6, { draft: true }), item('ACME/widgets', 7, { state: 'closed' }), item('ACME/widgets', 8, { pull_request: { merged_at: '2026-01-01T00:00:00Z' } })] });
  else if (q.includes('head:feature/SPRINT-42')) out({ items: [item('ACME/api', 9)] });
  else if (q.includes('head:SPRINT-42')) out({ items: [item('ACME/widgets', 5)] });
  else out({ items: [] });
}
else { process.stderr.write('fake gh: unsupported ' + args.join(' ')); process.exit(1); }
`;

describe('GitHub search by Jira key', () => {
  let root = '';
  let log = '';
  const saved = { stub: process.env.HOWLNESS_GH_STUB, log: process.env.FAKE_GH_LOG, noHosts: process.env.FAKE_GH_NO_HOSTS };

  beforeAll(() => {
    root = tempDir('jira-search');
    log = path.join(root, 'calls.log');
    fs.writeFileSync(path.join(root, 'fake-gh.mjs'), FAKE_GH);
    process.env.HOWLNESS_GH_STUB = path.join(root, 'fake-gh.mjs');
    process.env.FAKE_GH_LOG = log;
    delete process.env.FAKE_GH_NO_HOSTS;
  });
  afterAll(() => {
    if (saved.stub === undefined) delete process.env.HOWLNESS_GH_STUB; else process.env.HOWLNESS_GH_STUB = saved.stub;
    if (saved.log === undefined) delete process.env.FAKE_GH_LOG; else process.env.FAKE_GH_LOG = saved.log;
    if (saved.noHosts === undefined) delete process.env.FAKE_GH_NO_HOSTS; else process.env.FAKE_GH_NO_HOSTS = saved.noHosts;
  });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');

  it('maps an issue-search answer to open pull requests only, reading the repository from the address', () => {
    const payload = { items: [
      { number: 5, title: 'Widgets', html_url: 'https://ghe.example/ACME/widgets/pull/5', state: 'open', draft: false, repository_url: 'https://ghe.example/api/v3/repos/ACME/widgets', pull_request: { merged_at: null } },
      { number: 6, title: 'Draft', html_url: 'https://ghe.example/ACME/widgets/pull/6', state: 'open', draft: true, pull_request: { merged_at: null } },
      { number: 7, title: 'Closed', html_url: 'https://ghe.example/ACME/widgets/pull/7', state: 'closed', pull_request: { merged_at: null } },
      { number: 8, title: 'Merged', html_url: 'https://ghe.example/ACME/widgets/pull/8', state: 'open', pull_request: { merged_at: '2026-01-01T00:00:00Z' } },
      { number: 9, title: 'An issue', html_url: 'https://ghe.example/ACME/widgets/issues/9', state: 'open' },
      { number: 10, title: 'No address', state: 'open', repository_url: 'https://ghe.example/api/v3/repos/ACME/widgets', pull_request: { merged_at: null } },
      { number: 11, title: 'Broken', html_url: 'https://ghe.example/ACME/widgets/pull/oops', state: 'open', pull_request: { merged_at: null } },
    ] };
    expect(toJiraPrHits('ghe.example', payload)).toEqual([
      { host: 'ghe.example', repo: 'ACME/widgets', number: 5, title: 'Widgets', url: 'https://ghe.example/ACME/widgets/pull/5', draft: false },
      { host: 'ghe.example', repo: 'ACME/widgets', number: 6, title: 'Draft', url: 'https://ghe.example/ACME/widgets/pull/6', draft: true },
      { host: 'ghe.example', repo: 'ACME/widgets', number: 10, title: 'No address', url: 'https://ghe.example/ACME/widgets/pull/10', draft: false },
    ]);
  });

  it('searches title/body and head branches per host, open and draft only, and drops duplicates across the queries', async () => {
    const hits = await searchPullRequestsByKey({ host: 'ghe.example', key: 'SPRINT-42' });
    expect(hits.map((hit) => `${hit.host}/${hit.repo}#${hit.number}`)).toEqual([
      'ghe.example/ACME/api#9',
      'ghe.example/ACME/draft#6',
      'ghe.example/ACME/widgets#5',
    ]);
    expect(hits.find((hit) => hit.number === 6)?.draft).toBe(true);
    expect(calls()).toContain('ghe.example api -X GET search/issues -f q=SPRINT-42 type:pr is:open in:title,body -f per_page=100 --hostname ghe.example');
    expect(calls()).toContain('ghe.example api -X GET search/issues -f q=type:pr is:open head:SPRINT-42 -f per_page=100 --hostname ghe.example');
    expect(calls()).toContain('ghe.example api -X GET search/issues -f q=type:pr is:open head:feature/SPRINT-42 -f per_page=100 --hostname ghe.example');
    expect(calls()).toContain('ghe.example api -X GET search/issues -f q=type:pr is:open head:bugfix/SPRINT-42 -f per_page=100 --hostname ghe.example');
    expect(calls()).toContain('ghe.example api -X GET search/issues -f q=type:pr is:open head:fix/SPRINT-42 -f per_page=100 --hostname ghe.example');
  });

  it('refuses a string that is not a Jira key without calling gh', async () => {
    fs.writeFileSync(log, '');
    await expect(searchPullRequestsByKey({ host: 'ghe.example', key: 'not a key' })).rejects.toThrow(/Jira issue key/);
    expect(calls()).toBe('');
  });

  it('asks every configured host and leaves a note for a host that fails', async () => {
    const hosts = new GitHubHosts({ get: () => ({ hosts: ['ghe.example', 'broken.example'] }), save: () => ({}) } as never);
    const result = await hosts.searchJira('SPRINT-42');
    expect(result.prs.map((pr) => `${pr.host}/${pr.repo}#${pr.number}`)).toEqual([
      'ghe.example/ACME/api#9',
      'ghe.example/ACME/draft#6',
      'ghe.example/ACME/widgets#5',
    ]);
    expect(result.notes).toEqual(['broken.example: gh: HTTP 401']);
  });

  it('says why nothing can be searched when gh is signed in to no host', async () => {
    process.env.FAKE_GH_NO_HOSTS = '1';
    try {
      const hosts = new GitHubHosts({ get: () => ({ hosts: [] }), save: () => ({}) } as never);
      for (let i = 0; i < 100 && !hosts.available().gh; i += 1) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(hosts.available()).toEqual({ gh: true, hosts: [] });
      expect(await hosts.searchJira('SPRINT-42')).toEqual({ prs: [], notes: ['gh is not signed in to any host.'] });
    } finally {
      delete process.env.FAKE_GH_NO_HOSTS;
    }
  });
});
