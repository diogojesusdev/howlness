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
const isBranch = /^repos\\/[^/]+\\/[^/]+\\/branches\\/[^/]+$/.test(endpoint);
if (endpoint.startsWith('repos/open/')) {
  if (endpoint.endsWith('/protection/required_pull_request_reviews')) out({ required_approving_review_count: 1 });
  else out([{ type: 'deletion' }, { type: 'pull_request', parameters: { required_approving_review_count: 2 } }]);
} else if (endpoint.startsWith('repos/locked/')) {
  // A protected branch whose classic protection needs admin: unreadable, so the requirement is unknown.
  if (isBranch) out({ name: 'main', protected: true });
  else { process.stderr.write('gh: Not Found (HTTP 404)\\n'); process.exit(1); }
} else if (endpoint.startsWith('repos/noreview/')) {
  if (isBranch) out({ name: 'main', protected: false });
  else if (endpoint.endsWith('/protection/required_pull_request_reviews')) { process.stderr.write('gh: Forbidden (HTTP 403)\\n'); process.exit(1); }
  else out([]);
} else if (endpoint.startsWith('repos/aggregator/')) {
  // Like equipment-aggregator: the review requirement lives in a ruleset, the classic endpoint is 404.
  if (endpoint.endsWith('/protection/required_pull_request_reviews')) { process.stderr.write('gh: Not Found (HTTP 404)\\n'); process.exit(1); }
  else out([{ type: 'pull_request', parameters: { required_approving_review_count: 2 } }]);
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
    expect(await requiredApprovals({ host: 'github.com', repo: 'open/app', base: 'release/1.0' })).toEqual({ count: 2, known: true, readable: true });
    // A ruleset-only repo (the aggregator shape): the classic endpoint is 404, the ruleset still gives its number.
    expect(await requiredApprovals({ host: 'github.com', repo: 'aggregator/app', base: 'main' })).toEqual({ count: 2, known: true, readable: true });
  });

  it('says a requirement is unreadable on a protected branch whose classic protection needs admin', async () => {
    // Both settings 404/403 on a protected branch: not "none required".
    expect(await requiredApprovals({ host: 'github.com', repo: 'locked/app', base: 'main' })).toEqual({ count: null, known: true, readable: false });
    // An unprotected branch has nothing hidden: genuinely none.
    expect(await requiredApprovals({ host: 'github.com', repo: 'noreview/app', base: 'main' })).toEqual({ count: null, known: true, readable: true });
    // A read that failed for another reason (network) is not settled at all.
    expect(await requiredApprovals({ host: 'github.com', repo: 'flaky/app', base: 'main' })).toEqual({ count: null, known: false, readable: false });
  });

  it('remembers a readable answer per repo and base branch, but not a failed or unreadable read', async () => {
    const hosts = new GitHubHosts({ get: () => ({ hosts: [] }), save: () => undefined } as never);
    const before = calls('open');
    expect(await hosts.requiredApprovals('github.com', 'open/app', 'main')).toEqual({ count: 2, readable: true });
    const afterFirst = calls('open');
    expect(await hosts.requiredApprovals('github.com', 'open/app', 'main')).toEqual({ count: 2, readable: true });
    expect(calls('open')).toBe(afterFirst);
    expect(afterFirst).toBeGreaterThan(before);
    await hosts.requiredApprovals('github.com', 'flaky/app', 'main');
    const flaky = calls('flaky');
    await hosts.requiredApprovals('github.com', 'flaky/app', 'main');
    expect(calls('flaky')).toBeGreaterThan(flaky);
    // An unreadable answer is asked again too: admin access may have been granted since.
    await hosts.requiredApprovals('github.com', 'locked/app', 'main');
    const locked = calls('locked');
    await hosts.requiredApprovals('github.com', 'locked/app', 'main');
    expect(calls('locked')).toBeGreaterThan(locked);
  });
});
