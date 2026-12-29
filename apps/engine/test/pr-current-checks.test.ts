import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { currentChecks, prForBranch, prSummary, prView, reviewPrDetails, type ActionsRun, type GhCheck } from '../src/github.js';
import { tempDir } from './helpers/tmp.js';

const URL_BASE = 'https://h.example/acme/widgets/actions/runs';
const job = (workflowName: string, name: string, run: number, jobId: number, conclusion: string, extra: Partial<GhCheck> = {}): GhCheck => ({
  __typename: 'CheckRun', workflowName, name, status: 'COMPLETED', conclusion, detailsUrl: `${URL_BASE}/${run}/job/${jobId}`, ...extra,
});
const status = (context: string, state: string): GhCheck => ({ __typename: 'StatusContext', context, state, targetUrl: 'https://ci.example/build/1' });

/** Run 7001 and 7002 are two runs of one workflow on a pull request; 6001 and 6002 likewise; run 8001 stands alone. */
const RUNS: Record<number, ActionsRun> = {
  7001: { workflow: 70, event: 'pull_request' }, 7002: { workflow: 70, event: 'pull_request' },
  6001: { workflow: 60, event: 'pull_request' }, 6002: { workflow: 60, event: 'pull_request' },
  8001: { workflow: 80, event: 'pull_request' },
};
const describeRun = async (run: number) => RUNS[run] ?? null;

/** Eight rows as GitHub lists a head that two workflows re-ran once: each re-run left its stale row behind. */
const EIGHT: GhCheck[] = [
  // The older run of Tests finished after the newer one, so its failure is also the later in time.
  job('Tests', 'unit', 7001, 7101, 'FAILURE', { startedAt: '2030-01-01T10:00:00Z', completedAt: '2030-01-01T10:05:21Z' }),
  job('Tests', 'unit', 7002, 7102, 'SUCCESS', { startedAt: '2030-01-01T10:00:00Z', completedAt: '2030-01-01T10:05:00Z' }),
  job('Tests', 'lint', 7002, 7103, 'SUCCESS'),
  job('Deploy', 'build', 6001, 6101, 'CANCELLED'),
  job('Deploy', 'build', 6002, 6102, 'SUCCESS'),
  job('Docs', 'links', 8001, 8101, 'SUCCESS'),
  status('ci/external', 'SUCCESS'),
  job('Tests', 'types', 7002, 7104, 'SUCCESS'),
];
const names = (rows: GhCheck[]) => rows.map((row) => `${row.workflowName ?? row.context}/${row.name ?? ''}:${row.conclusion ?? row.state}`);

describe('the current checks of a head', () => {
  it('drops the stale failure and the stale cancellation of a re-run: eight rows are six checks, none failing', async () => {
    const current = await currentChecks(EIGHT, describeRun);
    expect(current).toHaveLength(6);
    expect(current.every((row) => row.conclusion !== 'FAILURE' && row.conclusion !== 'CANCELLED')).toBe(true);
  });

  it('orders by run, not by the order of the rows, nor by who finished last', async () => {
    const current = await currentChecks([...EIGHT].reverse(), describeRun);
    expect(names(current)).not.toContain('Tests/unit:FAILURE');
    expect(names(current)).toContain('Tests/unit:SUCCESS');
    expect(current).toHaveLength(6);
  });

  it('keeps a failure or a pending run that is the latest, and drops the older success under it', async () => {
    const rows = [
      job('Tests', 'unit', 7001, 7101, 'SUCCESS'),
      job('Tests', 'unit', 7002, 7102, 'FAILURE'),
      job('Deploy', 'build', 6001, 6101, 'SUCCESS'),
      job('Deploy', 'build', 6002, 6102, '', { status: 'IN_PROGRESS' }),
    ];
    const current = await currentChecks(rows, describeRun);
    expect(current.map((row) => row.detailsUrl)).toEqual([`${URL_BASE}/7002/job/7102`, `${URL_BASE}/6002/job/6102`]);
  });

  it('reads a re-run of one run by its job id: the later attempt has the greater one', async () => {
    const current = await currentChecks([job('Tests', 'unit', 7002, 7210, 'SUCCESS'), job('Tests', 'unit', 7002, 7102, 'FAILURE')], describeRun);
    expect(names(current)).toEqual(['Tests/unit:SUCCESS']);
  });

  it('never merges jobs that only share a name: another workflow, another workflow file of the same name, another event', async () => {
    const rows = [
      job('Tests', 'build', 7001, 7101, 'FAILURE'),
      job('Deploy', 'build', 6002, 6102, 'SUCCESS'),
    ];
    expect(await currentChecks(rows, describeRun)).toHaveLength(2);

    const sameName = [job('Tests', 'unit', 7002, 7102, 'SUCCESS'), job('Tests', 'unit', 8001, 8101, 'FAILURE')];
    expect(await currentChecks(sameName, describeRun)).toHaveLength(2);

    const events: Record<number, ActionsRun> = { 7001: { workflow: 70, event: 'push' }, 7002: { workflow: 70, event: 'pull_request' } };
    const pushAndPull = [job('Tests', 'unit', 7001, 7101, 'FAILURE'), job('Tests', 'unit', 7002, 7102, 'SUCCESS')];
    expect(await currentChecks(pushAndPull, async (run) => events[run] ?? null)).toHaveLength(2);
  });

  it('keeps every row it cannot place: an unreadable run, an unreadable link, a status, another app', async () => {
    expect(await currentChecks(EIGHT, async () => null)).toHaveLength(8);
    expect(await currentChecks(EIGHT, async () => { throw new Error('rate limited'); })).toHaveLength(8);

    const unplaced = [
      job('Tests', 'unit', 7001, 7101, 'FAILURE', { detailsUrl: 'https://ci.example/build/1' }),
      job('Tests', 'unit', 7002, 7102, 'SUCCESS', { detailsUrl: 'https://ci.example/build/2' }),
      { __typename: 'CheckRun', name: 'scan', conclusion: 'FAILURE', detailsUrl: `${URL_BASE}/7001/job/7101` },
      { __typename: 'CheckRun', name: 'scan', conclusion: 'SUCCESS', detailsUrl: `${URL_BASE}/7002/job/7102` },
      status('ci/external', 'FAILURE'), status('ci/external', 'SUCCESS'),
    ];
    expect(await currentChecks(unplaced, describeRun)).toHaveLength(6);
  });

  it('asks about nothing when no job is listed twice', async () => {
    const asked: number[] = [];
    const rows = EIGHT.filter((row) => row.conclusion !== 'FAILURE' && row.conclusion !== 'CANCELLED');
    expect(await currentChecks(rows, async (run) => { asked.push(run); return RUNS[run] ?? null; })).toEqual(rows);
    expect(asked).toEqual([]);
  });
});

/** A gh that lists the eight rows of a head and describes each run, recording its calls. */
const FAKE_GH = `
import fs from 'node:fs';
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_GH_LOG, args.join(' ') + '\\n');
const out = (value) => process.stdout.write(typeof value === 'string' ? value : JSON.stringify(value));
const { rollup, runs } = JSON.parse(fs.readFileSync(process.env.FAKE_GH_DATA, 'utf8'));
const pull = {
  number: 60, title: 'Widget planning', url: 'https://h.example/acme/widgets/pull/60', isDraft: false, state: 'OPEN',
  headRefName: 'howl/planning', baseRefName: 'main', headRefOid: 'a'.repeat(40), mergeable: 'MERGEABLE',
  author: { login: 'author' }, reviews: [], statusCheckRollup: rollup,
};
const run = args.find((arg) => /^repos\\/[^/]+\\/[^/]+\\/actions\\/runs\\/\\d+$/.test(arg));
if (args[0] === 'pr' && args[1] === 'list') out([pull]);
else if (args[0] === 'pr' && args[1] === 'view') out(pull);
else if (run && runs[run.split('/').pop()]) out(runs[run.split('/').pop()]);
else { process.stderr.write('gh: Not Found (HTTP 404)\\n'); process.exit(1); }
`;

describe('every read of a pull request agrees on its current checks', () => {
  let log = '';
  const saved = { stub: process.env.HOWLNESS_GH_STUB, log: process.env.FAKE_GH_LOG, data: process.env.FAKE_GH_DATA };

  beforeAll(() => {
    const root = tempDir('pr-current-checks');
    log = path.join(root, 'calls.log');
    fs.writeFileSync(path.join(root, 'fake-gh.mjs'), FAKE_GH);
    fs.writeFileSync(path.join(root, 'data.json'), JSON.stringify({
      rollup: EIGHT,
      runs: Object.fromEntries(Object.entries(RUNS).map(([id, run]) => [id, { workflow_id: run.workflow, event: run.event }])),
    }));
    process.env.HOWLNESS_GH_STUB = path.join(root, 'fake-gh.mjs');
    process.env.FAKE_GH_LOG = log;
    process.env.FAKE_GH_DATA = path.join(root, 'data.json');
  });
  afterAll(() => {
    for (const [key, value] of Object.entries({ HOWLNESS_GH_STUB: saved.stub, FAKE_GH_LOG: saved.log, FAKE_GH_DATA: saved.data })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });

  it('counts six passing and none failing in the branch lookup, the hover card and the check list', async () => {
    const host = 'h.example';
    const expected = { passing: 6, failing: 0, pending: 0 };
    expect((await prForBranch({ host, repo: 'acme/widgets', branch: 'howl/planning' }))?.checks).toEqual(expected);
    expect((await prSummary({ host, repo: 'acme/widgets', number: 60 })).checks).toEqual(expected);

    const details = reviewPrDetails(await prView({ host, repo: 'acme/widgets', number: 60 }));
    expect(details.checks).toHaveLength(6);
    expect(details.checks.some((check) => ['FAILURE', 'CANCELLED'].includes(check.state))).toBe(false);
  });

  it('describes each run once, however many reads there are', () => {
    const runs = fs.readFileSync(log, 'utf8').split('\n').filter((line) => /actions\/runs\/\d+/.test(line));
    expect(runs.length).toBeGreaterThan(0);
    expect(new Set(runs).size).toBe(runs.length);
  });
});
