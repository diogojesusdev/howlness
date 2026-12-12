import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScopeClone } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';

const git = vi.hoisted(() => ({ cloneRepo: vi.fn() }));
vi.mock('../src/git.js', async (original) => ({ ...(await original<typeof import('../src/git.js')>()), cloneRepo: git.cloneRepo }));

import { cloneErrorText, MAX_PARALLEL_CLONES, ScopeStore } from '../src/scopes.js';

describe('repo clone state', () => {
  const saved = process.env.HOWLNESS_DATA_DIR;
  beforeAll(() => {
    process.env.HOWLNESS_DATA_DIR = tempDir('scope-clone');
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.HOWLNESS_DATA_DIR; else process.env.HOWLNESS_DATA_DIR = saved;
  });
  beforeEach(() => {
    git.cloneRepo.mockReset();
    fs.rmSync(path.join(process.env.HOWLNESS_DATA_DIR!, 'scopes.json'), { force: true });
    fs.rmSync(path.join(process.env.HOWLNESS_DATA_DIR!, 'repos'), { recursive: true, force: true });
  });
  const okClone = async ({ dir }: { dir: string }) => {
    fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  };

  it('goes cloning, then ready, announcing each change', async () => {
    git.cloneRepo.mockImplementation(okClone);
    const store = new ScopeStore();
    const seen: string[] = [];
    store.use({ cloneChanged: (_id, clone) => seen.push(clone.state) });
    const scope = store.add({ kind: 'repo', host: 'github.com', repo: 'o/a' });
    expect(scope.clone).toEqual({ state: 'cloning' });
    await store.prepare(scope);
    expect(seen).toEqual(['cloning', 'ready']);
    expect(store.get(scope.id)!.clone).toEqual({ state: 'ready' });
  });

  it('keeps a failure readable and without credentials, and Retry clones again', async () => {
    git.cloneRepo.mockRejectedValueOnce(new Error('git clone failed: fatal: https://me:ghp_abcdefghijklmnop12345@github.com/o/b.git not found'));
    const store = new ScopeStore();
    const scope = store.add({ kind: 'repo', host: 'github.com', repo: 'o/b' });
    await store.prepare(scope);
    const failed = store.get(scope.id)!.clone as ScopeClone;
    expect(failed.state).toBe('failed');
    expect(failed.error).toContain('not found');
    expect(failed.error).not.toMatch(/ghp_|me:/);
    git.cloneRepo.mockImplementation(okClone);
    const seen: string[] = [];
    store.use({ cloneChanged: (_id, clone) => seen.push(clone.state) });
    await store.prepare(scope);
    expect(seen).toEqual(['cloning', 'ready']);
    expect(store.get(scope.id)!.clone).toEqual({ state: 'ready' });
  });

  it('prepareAll clones the repos without a clone, at most MAX_PARALLEL_CLONES at once', async () => {
    let running = 0;
    let peak = 0;
    git.cloneRepo.mockImplementation(async (input: { dir: string }) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running -= 1;
      await okClone(input);
    });
    const store = new ScopeStore();
    for (const name of ['a', 'b', 'c', 'd', 'e']) store.add({ kind: 'repo', host: 'github.com', repo: `o/${name}` });
    await store.prepareAll();
    expect(git.cloneRepo).toHaveBeenCalledTimes(5);
    expect(peak).toBe(MAX_PARALLEL_CLONES);
    expect(store.list().every((scope) => scope.clone?.state === 'ready')).toBe(true);
    // Nothing is missing now, so a second pass clones nothing.
    await store.prepareAll();
    expect(git.cloneRepo).toHaveBeenCalledTimes(5);
  });

  it('scrubs tokens from error text', () => {
    expect(cloneErrorText(new Error('x https://u:p@h/r.git github_pat_AAAA_bbb'))).toBe('x https://h/r.git ***');
  });
});
