import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PostedReviewComment, Review, ReviewFreshness, Scope } from '@howlness/protocol';
import { startEngine, type Harness } from './helpers/engine.js';
import { removeTempDir, tempDir } from './helpers/tmp.js';

/**
 * PR Reviews on a booted engine with the mock model and a fake gh CLI: a
 * review runs in its own session, can be stopped mid-turn, and the run
 * history keeps the stopped run next to the next one.
 */
let harness: Harness;
let sourceRoot: string;
let sourceRepo: string;
let folderRoot = '';
let headSha: string;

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

const reviewOf = async (id: string) => (await harness.api<Review[]>('GET', '/api/reviews')).find((item) => item.id === id)!;

describe('PR reviews (engine)', () => {
  beforeAll(async () => {
    sourceRoot = tempDir('review-source-');
    sourceRepo = path.join(sourceRoot, 'repo');
    fs.mkdirSync(path.join(sourceRepo, 'src'), { recursive: true });
    fs.writeFileSync(path.join(sourceRepo, 'src', 'a.ts'), 'const a = 1;\nconst b = 3;\n');
    execFileSync('git', ['init', '-q', sourceRepo]);
    execFileSync('git', ['add', '.'], { cwd: sourceRepo });
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'Create reviewed head'], { cwd: sourceRepo });
    headSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: sourceRepo, encoding: 'utf8' }).trim();
    process.env.FAKE_GH_HEAD_FILE = path.join(sourceRoot, 'head.txt');
    fs.writeFileSync(process.env.FAKE_GH_HEAD_FILE, headSha);
    process.env.HOWLNESS_GH_STUB = path.join(import.meta.dirname, 'helpers', 'fake-gh.mjs');
    harness = await startEngine(await freePort());
  }, 90_000);

  afterAll(async () => {
    await harness?.stop();
    delete process.env.HOWLNESS_GH_STUB;
    delete process.env.FAKE_GH_HEAD_FILE;
    if (sourceRoot) removeTempDir(sourceRoot);
    if (folderRoot) removeTempDir(folderRoot);
  });

  it('reuses a folder workspace whose git remote is the pull request repository', async () => {
    folderRoot = tempDir('review-folder-');
    execFileSync('git', ['init', '-q', folderRoot]);
    execFileSync('git', ['remote', 'add', 'origin', 'git@h.example:acme/folder-widgets.git'], { cwd: folderRoot });
    const folderScope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: folderRoot });

    const review = await harness.api<Review>('POST', '/api/reviews', { url: 'https://h.example/acme/folder-widgets/pull/5' });
    expect(review).toMatchObject({ scopeId: folderScope.id, host: 'h.example', repo: 'acme/folder-widgets' });
    const state = await harness.api<{ scopes: Scope[] }>('GET', '/api/state');
    expect(state.scopes.some((item) => item.kind === 'repo' && item.host === 'h.example' && item.repo === 'acme/folder-widgets')).toBe(false);
  });

  it('resolves GitHub profile names and falls back when a profile has no name', async () => {
    expect(await harness.api('GET', '/api/github/user-name?host=h.example&login=profile-author'))
      .toBe('Alice Example (alice@example.com)');
    expect(await harness.api('GET', '/api/github/user-name?host=other.example&login=profile-author')).toBe('Other Alice');
    expect(await harness.api('GET', '/api/github/user-name?host=h.example&login=no-profile')).toBeNull();
    await expect(harness.api('GET', '/api/github/user-name?host=h.example&login=profile-fail')).rejects.toThrow(/Profile lookup failed/);
    await expect(harness.api('GET', '/api/github/user-name?host=h.example&login=bad%2Fname')).rejects.toThrow(/400/);
  });

  it('stops a running review, keeps it in the history, and runs the next one to the end', async () => {
    const review = await harness.api<Review>('POST', '/api/reviews', { url: 'https://h.example/acme/widgets/pull/5' });
    expect(review.title).toBe('Widgets [slow]');
    expect(review.headSha).toBe(headSha);
    const state = await harness.api<{ scopes: Scope[] }>('GET', '/api/state');
    const repo = state.scopes.find((item) => item.id === review.scopeId)!;
    expect(repo).toMatchObject({ kind: 'repo', host: 'h.example', repo: 'acme/widgets' });
    execFileSync('git', ['clone', '-q', sourceRepo, repo.path]);

    const first = await harness.api<Review['runs'][number]>('POST', `/api/reviews/${review.id}/runs`, { kind: 'single' });
    const running = await harness.waitFor(async () => {
      const run = (await reviewOf(review.id)).runs[0];
      return run?.slots?.[0]?.sessionId && run.state === 'running' ? run : null;
    });
    const sessionId = running.slots![0]!.sessionId!;
    const sessionState = await harness.api<{ sessions: Array<{ id: string; kind: string; presetId: string; state: string }> }>('GET', '/api/state');
    const summary = sessionState.sessions.find((item) => item.id === sessionId)!;
    expect(summary.kind).toBe('review');
    expect(summary.presetId).toBe('code-reviewer');

    await expect(harness.api('POST', `/api/reviews/${review.id}/runs`, { kind: 'single' })).rejects.toThrow(/409/);
    await harness.api('POST', `/api/reviews/${review.id}/runs/${first.id}/stop`);
    const stopped = await harness.waitFor(async () => {
      const run = (await reviewOf(review.id)).runs[0];
      return run?.state === 'stopped' ? run : null;
    });
    expect(stopped.slots?.[0]?.state).toBe('stopped');
    expect(stopped.finishedAt).toBeTruthy();

    const second = await harness.api<Review['runs'][number]>('POST', `/api/reviews/${review.id}/runs`, { kind: 'single' });
    // The deterministic model streams text but does not write review artifacts.
    const output = path.join(harness.dataDir, 'reviews', review.id, second.id, 'review');
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'findings.json'), JSON.stringify({ verdict: 'APPROVE', findings: [] }));
    const done = await harness.waitFor(async () => {
      const run = (await reviewOf(review.id)).runs[0];
      return run?.state === 'done' || run?.state === 'error' ? run : null;
    }, 60_000);
    expect(done.id).toBe(second.id);
    expect(done.error ?? done.state).toBe('done');

    const history = (await reviewOf(review.id)).runs;
    expect(history.map((run) => [run.id, run.state])).toEqual([[second.id, 'done'], [first.id, 'stopped']]);

    await harness.api('DELETE', `/api/reviews/${review.id}/runs/${first.id}`);
    expect((await reviewOf(review.id)).runs.map((run) => run.id)).toEqual([second.id]);
    expect(await harness.api('GET', `/api/reviews/${review.id}/head`)).toMatchObject({ headSha, stale: 0 });

    // The page polls the pull request: nothing moved, so nothing is flagged.
    expect(await harness.api<ReviewFreshness>('GET', `/api/reviews/${review.id}/freshness`)).toMatchObject({ headSha, moved: false, findings: {}, posted: {} });
    // One comment goes to GitHub on its own, in the user's name, and is kept in the posted list.
    const single = await harness.api<PostedReviewComment>('POST', `/api/reviews/${review.id}/comment`, { path: 'src/a.ts', line: 2, body: 'One comment, posted alone' });
    expect(single).toMatchObject({ ghId: 321, line: 2, path: 'src/a.ts' });
    expect((await reviewOf(review.id)).posted?.map((item) => item.id)).toEqual([single.id]);
    await expect(harness.api('POST', `/api/reviews/${review.id}/comment`, { path: 'src/a.ts', line: 2, body: ' ' })).rejects.toThrow(/400/);
  });

  it('lists review groups, refuses a bad key and a Jira item with no pull request, and shows a review cost only once it has one', async () => {
    expect(await harness.api('GET', '/api/review-groups')).toEqual([]);
    await expect(harness.api('POST', '/api/review-groups', { key: 'not a key' })).rejects.toThrow(/400/);
    await expect(harness.api('POST', '/api/review-groups', { key: 'NOPE-1' })).rejects.toThrow(/No pull request of NOPE-1/);
    const reviews = await harness.api<Review[]>('GET', '/api/reviews');
    expect(reviews.length).toBeGreaterThan(0);
    expect(reviews.every((item) => item.cost === null || item.cost === undefined || typeof item.cost === 'object')).toBe(true);
  });
});
