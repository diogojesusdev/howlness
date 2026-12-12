import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { tempDir } from './helpers/tmp.js';

const git = vi.hoisted(() => ({ cloneRepo: vi.fn() }));
vi.mock('../src/git.js', async (original) => ({ ...(await original<typeof import('../src/git.js')>()), cloneRepo: git.cloneRepo }));

import { ScopeStore } from '../src/scopes.js';
import { OpenSpecDetector } from '../src/features/openspec/detect.js';
import { openspecScopeHooks, warmDetection } from '../src/features/openspec/scopeHooks.js';

describe('OpenSpec detection follows the clone', () => {
  const saved = process.env.HOWLNESS_DATA_DIR;
  beforeAll(() => { process.env.HOWLNESS_DATA_DIR = tempDir('openspec-clone'); });
  afterAll(() => { if (saved === undefined) delete process.env.HOWLNESS_DATA_DIR; else process.env.HOWLNESS_DATA_DIR = saved; });
  beforeEach(() => {
    git.cloneRepo.mockReset();
    fs.rmSync(path.join(process.env.HOWLNESS_DATA_DIR!, 'scopes.json'), { force: true });
    fs.rmSync(path.join(process.env.HOWLNESS_DATA_DIR!, 'repos'), { recursive: true, force: true });
  });

  it('finds openspec/ as soon as the clone is ready and pushes the scope state', async () => {
    git.cloneRepo.mockImplementation(async ({ dir }: { dir: string }) => {
      fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
      fs.mkdirSync(path.join(dir, 'openspec', 'changes'), { recursive: true });
    });
    const detector = new OpenSpecDetector({ useWatch: false, cli: () => null });
    const store = new ScopeStore();
    const pushed: Array<string | undefined> = [];
    store.use(openspecScopeHooks({
      detector,
      scopes: store,
      publish: (id) => pushed.push(store.get(id)?.openspec?.root),
    }));
    const scope = store.add({ kind: 'repo', host: 'github.com', repo: 'o/spec' });
    // Detected (as a miss) while the folder did not exist yet.
    expect(scope.openspec).toBeUndefined();
    await store.prepare(scope);
    expect(store.get(scope.id)!.openspec?.root).toBe(scope.path);
    expect(pushed).toEqual([scope.path]);
    detector.dispose();
  });

  it('warms every scope whose folder exists and skips missing ones', () => {
    const dir = tempDir('openspec-warm');
    fs.mkdirSync(path.join(dir, 'openspec'), { recursive: true });
    const detector = new OpenSpecDetector({ useWatch: false, cli: () => null });
    const seen: string[] = [];
    const spy = vi.spyOn(detector, 'info').mockImplementation((scope) => { seen.push(scope.id); return null; });
    const store = new ScopeStore();
    const folder = store.add({ kind: 'folder', path: dir });
    store.add({ kind: 'repo', host: 'github.com', repo: 'o/missing' });
    seen.length = 0;
    warmDetection(store, detector);
    expect(seen).toEqual([folder.id]);
    spy.mockRestore();
    detector.dispose();
  });
});
