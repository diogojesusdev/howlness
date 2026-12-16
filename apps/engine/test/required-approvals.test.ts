import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GitHubHosts } from '../src/hosts.js';
import { requiredApprovals } from '../src/github.js';
import { tempDir } from './helpers/tmp.js';

/** A gh that answers the branch protection and ruleset reads per repo, and records every call. */
const FAKE_GH = `
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_GH_LOG, args.join(' ') + '\\n');
const endpoint = args[1] ?? '';
const out = (value) => process.stdout.write(JSON.stringify(value));
if (endpoint.startsWith('repos/open/')) {
  if (endpoint.endsWith('/protection/required_pull_request_reviews')) out({ required_approving_review_count: 1 });
  else out([{ type: 'deletion' }, { type: 'pull_request', parameters: { required_approving_review_count: 2 } }]);
} else if (endpoint.startsWith('repos/locked/')) {
  process.stderr.write('gh: Not Found (HTTP 404)\\n'); process.exit(1);
} else if (endpoint.startsWith('repos/noreview/')) {
  if (endpoint.endsWith('/protection/required_pull_request_reviews')) { process.stderr.write('gh: Forbidden (HTTP 403)\\n'); process.exit(1); }
  else out([]);
} else { process.stderr.write('gh: connection reset\\n'); process.exit(1); }
`;

describe('required approving reviews of a base branch', () => {
  let log = '';
  const saved = { stub: process.env.HOWLNESS_GH_STUB, log: process.env.FAKE_GH_LOG };

  beforeAll(() => {
    const root = tempDir('required-approvals');
    log = path.join(root, 'calls.log');
    fs.writeFileSync(path.join(root, 'fake-gh.mjs'), FAKE_GH);
    process.env.HOWLNESS_GH_STUB = path.join(root, 'fake-gh.mjs');
    process.env.FAKE_GH_LOG = log;
  });
  afterAll(() => {
    if (saved.stub === undefined) delete process.env.HOWLNESS_GH_STUB; else process.env.HOWLNESS_GH_STUB = saved.stub;
    if (saved.log === undefined) delete process.env.FAKE_GH_LOG; else process.env.FAKE_GH_LOG = saved.log;
  });
  const calls = (repo: string) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '').split('\n').filter((line) => line.includes(`repos/${repo}/`)).length;

  it('takes the strictest of branch protection and rulesets', async () => {
    expect(await requiredApprovals({ host: 'github.com', repo: 'open/app', base: 'release/1.0' })).toEqual({ count: 2, known: true });
  });

  it('answers "unknown" without failing when the settings cannot be read, or none require a review', async () => {
    expect(await requiredApprovals({ host: 'github.com', repo: 'locked/app', base: 'main' })).toEqual({ count: null, known: true });
    expect(await requiredApprovals({ host: 'github.com', repo: 'noreview/app', base: 'main' })).toEqual({ count: null, known: true });
  });

  it('remembers a settled answer per repo and base branch, but not a failed read', async () => {
    const hosts = new GitHubHosts({ get: () => ({ hosts: [] }), save: () => undefined } as never);
    const before = calls('open');
    expect(await hosts.requiredApprovals('github.com', 'open/app', 'main')).toBe(2);
    const afterFirst = calls('open');
    expect(await hosts.requiredApprovals('github.com', 'open/app', 'main')).toBe(2);
    expect(calls('open')).toBe(afterFirst);
    expect(afterFirst).toBeGreaterThan(before);
    await hosts.requiredApprovals('github.com', 'flaky/app', 'main');
    const flaky = calls('flaky');
    await hosts.requiredApprovals('github.com', 'flaky/app', 'main');
    expect(calls('flaky')).toBeGreaterThan(flaky);
  });
});
