import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitHubHosts } from '../src/hosts.js';
import { ciInFlux, PR_IN_FLUX_TTL_MS, PR_NONE_TTL_MS, PR_SETTLED_TTL_MS, prTtl, shared } from '../src/pr-freshness.js';
import { tempDir } from './helpers/tmp.js';

const pr = (state: string, checks?: { passing?: number; failing?: number; pending?: number }) =>
  ({ state, ...(checks ? { checks: { passing: 0, failing: 0, pending: 0, ...checks } } : {}) });

describe('how long a pull request lookup is kept', () => {
  it('keeps it briefly while CI is running or failing, and longer once it is settled', () => {
    expect(prTtl(pr('OPEN', { failing: 2 }))).toBe(PR_IN_FLUX_TTL_MS);
    expect(prTtl(pr('OPEN', { pending: 1, passing: 3 }))).toBe(PR_IN_FLUX_TTL_MS);
    expect(prTtl(pr('OPEN', { passing: 5 }))).toBe(PR_SETTLED_TTL_MS);
    expect(prTtl(pr('MERGED', { failing: 1 }))).toBe(PR_SETTLED_TTL_MS);
    expect(prTtl(null)).toBe(PR_NONE_TTL_MS);
    expect(PR_IN_FLUX_TTL_MS).toBeLessThan(PR_NONE_TTL_MS);
    expect(PR_NONE_TTL_MS).toBeLessThan(PR_SETTLED_TTL_MS);
    expect(ciInFlux(pr('OPEN'))).toBe(false);
  });

  it('shares one read between callers that ask while it runs', async () => {
    const flights = new Map<string, Promise<number>>();
    let calls = 0;
    const read = async () => { calls += 1; const mine = calls; await new Promise((resolve) => setTimeout(resolve, 10)); return mine; };
    const [a, b, c] = await Promise.all([shared(flights, 'k', read), shared(flights, 'k', read), shared(flights, 'other', read)]);
    expect([a, b, calls]).toEqual([1, 1, 2]);
    expect(c).toBe(2);
    await shared(flights, 'k', read);
    expect(calls).toBe(3);
  });
});

/** A gh whose pull request answers from a file, so a test can turn the checks green between two reads. */
const FAKE_GH = `
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_GH_LOG, args.join(' ') + '\\n');
const state = fs.readFileSync(process.env.FAKE_GH_STATE, 'utf8').trim();
const rollup = state === 'failing'
  ? [{ name: 'Build', conclusion: 'FAILURE' }, { name: 'Unit tests', conclusion: 'FAILURE' }]
  : [{ name: 'Build', conclusion: 'SUCCESS' }, { name: 'Unit tests', conclusion: 'SUCCESS' }];
const pr = { number: 7, title: 'Add', url: 'https://github.com/acme/api/pull/7', state: 'OPEN', isDraft: false, headRefName: 'feat/x', baseRefName: 'main', statusCheckRollup: rollup, reviews: [] };
if (args[0] === 'pr' && args[1] === 'list') process.stdout.write(JSON.stringify([pr]));
else if (args[0] === 'pr' && args[1] === 'view') process.stdout.write(JSON.stringify(pr));
else { process.stderr.write('fake gh: unsupported ' + args.join(' ')); process.exit(1); }
`;

describe('GitHubHosts follows CI of a pull request', () => {
  let root = '';
  let log = '';
  let statePath = '';
  const saved = { stub: process.env.HOWLNESS_GH_STUB, log: process.env.FAKE_GH_LOG, state: process.env.FAKE_GH_STATE };
  const hosts = () => new GitHubHosts({ get: () => ({ hosts: [] }), save: () => undefined } as never);
  const calls = (kind: string) => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter((line) => line.startsWith(kind)).length : 0);

  beforeAll(() => {
    root = tempDir('ci-fresh');
    log = path.join(root, 'calls.log');
    statePath = path.join(root, 'state');
    fs.writeFileSync(path.join(root, 'fake-gh.mjs'), FAKE_GH);
    process.env.HOWLNESS_GH_STUB = path.join(root, 'fake-gh.mjs');
    process.env.FAKE_GH_LOG = log;
    process.env.FAKE_GH_STATE = statePath;
  });
  beforeEach(() => {
    fs.rmSync(log, { force: true });
    fs.writeFileSync(statePath, 'failing');
  });
  afterAll(() => {
    vi.useRealTimers();
    for (const [key, value] of [['HOWLNESS_GH_STUB', saved.stub], ['FAKE_GH_LOG', saved.log], ['FAKE_GH_STATE', saved.state]] as const) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });

  it('asks gh once for several panels asking together', async () => {
    const github = hosts();
    const found = await Promise.all([1, 2, 3].map(() => github.prFor('github.com', 'acme/api', 'feat/x')));
    expect(found.every((item) => item?.checks?.failing === 2)).toBe(true);
    expect(calls('pr list')).toBe(1);
  });

  it('sees the checks turn green after the short in-flux time, and then keeps the settled answer longer', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const github = hosts();
      expect((await github.prFor('github.com', 'acme/api', 'feat/x'))?.checks?.failing).toBe(2);
      fs.writeFileSync(statePath, 'passing');

      vi.setSystemTime(Date.now() + 2_000);
      expect((await github.prFor('github.com', 'acme/api', 'feat/x'))?.checks?.failing).toBe(2);
      expect(calls('pr list')).toBe(1);

      vi.setSystemTime(Date.now() + PR_IN_FLUX_TTL_MS);
      expect((await github.prFor('github.com', 'acme/api', 'feat/x'))?.checks).toEqual({ passing: 2, failing: 0, pending: 0 });
      expect(calls('pr list')).toBe(2);

      vi.setSystemTime(Date.now() + PR_IN_FLUX_TTL_MS + 1_000);
      await github.prFor('github.com', 'acme/api', 'feat/x');
      expect(calls('pr list')).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads the failing check names again soon, so the names clear once a re-run passes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const github = hosts();
      const names = async () => (await github.prChecks('github.com', 'acme/api', 7)).filter((check) => check.state === 'FAILURE').map((check) => check.name);
      expect((await names()).length).toBe(2);
      fs.writeFileSync(statePath, 'passing');
      vi.setSystemTime(Date.now() + PR_IN_FLUX_TTL_MS + 1);
      expect(await names()).toEqual([]);
      expect(calls('pr view')).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
