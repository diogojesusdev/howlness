import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RelatedPrCandidates, RelatedPrReason, PullRequest, Scope } from '@howlness/protocol';
import { startEngine, type Harness } from './helpers/engine.js';
import { repoRoot, tempDir } from './helpers/tmp.js';
import { copyFixture } from './openspec/fixtures.js';

/**
 * The open pull requests of a repo on a GitHub Enterprise host, and the suggestions for a change, on a booted engine.
 * A gh stand-in logs `GH_HOST` and the arguments of every call, so the host that reaches gh is asserted.
 */
const FAKE_GH = `
import fs from 'node:fs';
const args = process.argv.slice(2);
const host = process.env.GH_HOST || 'github.com';
fs.appendFileSync(process.env.FAKE_GH_LOG, host + ' ' + args.join(' ') + '\\n');
const out = (value) => process.stdout.write(JSON.stringify(value));
const item = (number, head) => ({ number, title: 'PR ' + number, url: 'https://' + host + '/x/y/pull/' + number, isDraft: false, state: 'OPEN', headRefName: head, baseRefName: 'main',
  author: number === 13 ? { login: 'octocat' } : { login: 'mona', name: 'Mona Lisa' } });
if (args[0] === '--version') process.stdout.write('gh version 2 (fake)\\n');
else if (args[0] === 'pr' && args[1] === 'list') {
  const repo = args[args.indexOf('--repo') + 1];
  const head = args.includes('--head') ? args[args.indexOf('--head') + 1] : null;
  if (host !== 'ghe.example') { process.stderr.write('gh: HTTP 404: Not Found'); process.exit(1); }
  if (repo === 'ghe.example/PRICE/equipment-aggregator') out(head ? [] : [item(12, 'feat/other'), item(13, 'feat/harden-auth'), item(14, 'misc')]);
  else if (repo === 'ghe.example/PRICE/specs') out(head ? [item(20, head)] : [item(20, 'feat/harden-auth'), item(21, 'fix/PROJ-42-typo')]);
  else { process.stderr.write('gh: HTTP 404: Not Found'); process.exit(1); }
} else { process.stderr.write('fake gh: unsupported ' + args.join(' ')); process.exit(1); }
`;

let harness: Harness;
let store = '';
let scope: Scope;
let log = '';
let stubDir = '';
const ceiling = process.env.GIT_CEILING_DIRECTORIES;
const saved = { stub: process.env.HOWLNESS_GH_STUB, log: process.env.FAKE_GH_LOG };

const git = (dir: string, args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe', windowsHide: true }).toString().trim();

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const base = () => `/api/scopes/${scope.id}/openspec`;
const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');

describe('related PRs on a GitHub Enterprise host (engine)', () => {
  beforeAll(async () => {
    process.env.GIT_CEILING_DIRECTORIES = path.join(repoRoot, '.test-tmp');
    stubDir = tempDir('related-gh-');
    log = path.join(stubDir, 'calls.log');
    fs.writeFileSync(path.join(stubDir, 'fake-gh.mjs'), FAKE_GH);
    process.env.HOWLNESS_GH_STUB = path.join(stubDir, 'fake-gh.mjs');
    process.env.FAKE_GH_LOG = log;
    harness = await startEngine(await freePort());
    store = copyFixture('tdd-store');
    const proposal = path.join(store, 'openspec', 'changes', 'harden-auth', 'proposal.md');
    fs.appendFileSync(proposal, '\nDepends on https://ghe.example/PRICE/equipment-aggregator/pull/12 and acme/missing#3.\n');
    fs.writeFileSync(path.join(store, 'a.txt'), 'a\n');
    git(store, ['init', '-q', '-b', 'main']);
    git(store, ['add', '-A']);
    git(store, ['commit', '-q', '-m', 'start']);
    git(store, ['remote', 'add', 'origin', 'https://ghe.example/PRICE/specs.git']);
    scope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: store });
  }, 90_000);

  afterAll(() => {
    harness?.stop();
    for (const dir of [store, stubDir]) if (dir) fs.rmSync(dir, { recursive: true, force: true });
    if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES; else process.env.GIT_CEILING_DIRECTORIES = ceiling;
    if (saved.stub === undefined) delete process.env.HOWLNESS_GH_STUB; else process.env.HOWLNESS_GH_STUB = saved.stub;
    if (saved.log === undefined) delete process.env.FAKE_GH_LOG; else process.env.FAKE_GH_LOG = saved.log;
  });

  it('lists the open PRs of a repo on the host the picker returned, and says why some look related to the change', async () => {
    const query = new URLSearchParams({ host: 'ghe.example', repo: 'PRICE/equipment-aggregator', change: 'harden-auth' });
    const listed = await harness.api<{ prs: PullRequest[]; hints: Record<number, RelatedPrReason[]> }>('GET', `${base()}/related-prs/open?${query}`);
    expect(listed.prs.map((item) => item.number)).toEqual([12, 13, 14]);
    // Who opened each: the profile name when the account has one, the login when it does not.
    expect(listed.prs.map((item) => item.author)).toEqual([
      { login: 'mona', name: 'Mona Lisa' }, { login: 'octocat', name: null }, { login: 'mona', name: 'Mona Lisa' },
    ]);
    expect(listed.hints[13]).toEqual([{ kind: 'branch', label: 'same branch' }]);
    expect(listed.hints[12]).toEqual([{ kind: 'mention', label: 'mentioned in proposal' }]);
    expect(listed.hints[14]).toBeUndefined();
    expect(calls()).toContain('ghe.example pr list --repo ghe.example/PRICE/equipment-aggregator --state open');
  });

  it('answers the plain listing without a change, and a repo it cannot read with a status the picker can show', async () => {
    const query = new URLSearchParams({ host: 'ghe.example', repo: 'PRICE/equipment-aggregator' });
    expect((await harness.api<{ prs: PullRequest[] }>('GET', `${base()}/related-prs/open?${query}`)).prs).toHaveLength(3);
    await expect(harness.api('GET', `${base()}/related-prs/open?host=ghe.example&repo=PRICE/nowhere`)).rejects.toThrow(/404|Not Found/i);
  });

  it('suggests the PRs of the change\'s repos and mentions, best first, without the change\'s own PR or unreadable repos', async () => {
    const found = await harness.api<RelatedPrCandidates>('GET', `${base()}/changes/harden-auth/related-prs/candidates`);
    expect(found.candidates.map((item) => `${item.repo}#${item.number}:${item.reasons[0]!.kind}`)).toEqual([
      'PRICE/equipment-aggregator#13:branch', 'PRICE/specs#21:key', 'PRICE/equipment-aggregator#12:mention',
    ]);
    expect(found.candidates[1]!.reasons[0]!.label).toBe('PROJ-42 in branch');
    expect(found.note).toMatch(/acme\/missing/);
  });
});
