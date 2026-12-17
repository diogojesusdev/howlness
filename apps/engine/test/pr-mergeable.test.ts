import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listPullRequests, prForBranch, prStanding, prSummary } from '../src/github.js';
import { tempDir } from './helpers/tmp.js';

/**
 * A gh that answers the pull request reads for three repos: one whose PR conflicts with its base, one that merges
 * cleanly, and one whose mergeability GitHub has not worked out yet (it answers UNKNOWN until it has). It records every
 * call, so a test can check that the reads ask for mergeability at all: gh only returns the fields a call lists.
 */
const FAKE_GH = `
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_GH_LOG, args.join(' ') + '\\n');
const out = (value) => process.stdout.write(typeof value === 'string' ? value : JSON.stringify(value));
const repoArg = args.includes('--repo') ? args[args.indexOf('--repo') + 1] ?? '' : '';
const repo = repoArg.split('/').slice(1).join('/');
const mergeable = repo === 'acme/conflicted' ? 'CONFLICTING' : repo === 'acme/clean' ? 'MERGEABLE' : 'UNKNOWN';
const pull = {
  number: 181, title: 'Equipment planning', url: 'https://h.example/acme/conflicted/pull/181', isDraft: false,
  state: 'OPEN', headRefName: 'howl/planning', baseRefName: 'main', headRefOid: 'a'.repeat(40), mergeable,
  author: { login: 'author' }, reviews: [{ author: { login: 'reviewer' }, state: 'APPROVED' }], statusCheckRollup: [],
};
if (args[0] === 'pr' && args[1] === 'list') out(repoArg ? [pull] : []);
else if (args[0] === 'pr' && args[1] === 'view') out(pull);
else if (args[0] === 'api' && args.some((arg) => /^repos\\/[^/]+\\/[^/]+\\/compare\\//.test(arg))) out({ behind_by: 0 });
else { process.stderr.write('gh: unexpected call ' + args.join(' ') + '\\n'); process.exit(1); }
`;

describe('whether a pull request conflicts with its base', () => {
  let log = '';
  const saved = { stub: process.env.HOWLNESS_GH_STUB, log: process.env.FAKE_GH_LOG };

  beforeAll(() => {
    const root = tempDir('pr-mergeable');
    log = path.join(root, 'calls.log');
    fs.writeFileSync(path.join(root, 'fake-gh.mjs'), FAKE_GH);
    process.env.HOWLNESS_GH_STUB = path.join(root, 'fake-gh.mjs');
    process.env.FAKE_GH_LOG = log;
  });
  afterAll(() => {
    if (saved.stub === undefined) delete process.env.HOWLNESS_GH_STUB; else process.env.HOWLNESS_GH_STUB = saved.stub;
    if (saved.log === undefined) delete process.env.FAKE_GH_LOG; else process.env.FAKE_GH_LOG = saved.log;
  });

  const asked = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');

  it('marks a conflicting PR on every read, and leaves the field out when it merges cleanly or says UNKNOWN', async () => {
    const host = 'h.example';
    expect((await prSummary({ host, repo: 'acme/conflicted', number: 181 })).conflict).toBe(true);
    expect((await prSummary({ host, repo: 'acme/clean', number: 181 })).conflict).toBeUndefined();
    // UNKNOWN is not a clean merge, but it is not a conflict either: the card then says nothing about merging.
    expect((await prSummary({ host, repo: 'acme/unknown', number: 181 })).conflict).toBeUndefined();

    const standing = await prStanding({ host, repo: 'acme/conflicted', number: 181 });
    expect(standing).toMatchObject({ conflict: true, base: 'main', behindBy: 0 });
    expect((await prStanding({ host, repo: 'acme/clean', number: 181 })).conflict).toBe(false);

    expect((await prForBranch({ host, repo: 'acme/conflicted', branch: 'howl/planning' }))?.conflict).toBe(true);
    expect((await listPullRequests({ host, repo: 'acme/clean' }))[0]?.conflict).toBeUndefined();
  });

  it('asks gh for mergeability in every read, since gh only returns the fields it was asked for', () => {
    const reads = asked().split('\n').filter((line) => line.startsWith('pr '));
    expect(reads.length).toBeGreaterThan(0);
    for (const call of reads) expect(call).toContain('mergeable');
  });
});
