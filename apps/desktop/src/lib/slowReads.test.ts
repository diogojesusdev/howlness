import { describe, expect, it } from 'vitest';
import { isSlowRead, SlowReads } from './slowReads';

const later = () => {
  let done!: (value: string) => void;
  const promise = new Promise<string>((resolve) => { done = resolve; });
  return { promise, done };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the reads that keep a screen fresh', () => {
  it('are told apart from what a click asks for', () => {
    expect(['/api/scopes/a/git', '/api/scopes/a/openspec/changes/x/report', '/api/scopes/a/openspec/changes/x/env', '/api/scopes/a/openspec/repo-candidates'].every(isSlowRead)).toBe(true);
    expect(['/api/sessions/s/chat', '/api/scopes/a/openspec', '/api/scopes/a/openspec/changes/x', '/api/scopes/a/openspec/changes/repos'].some(isSlowRead)).toBe(false);
  });

  it('never overlap themselves: everyone who asks meanwhile shares the one that follows', async () => {
    const reads = new SlowReads();
    const runs = [later(), later()];
    let started = 0;
    const run = () => runs[started++]!.promise;
    const first = reads.read('/a', run);
    const second = reads.read('/a', run);
    expect(reads.read('/a', run)).toBe(second);
    await settle();
    expect(started).toBe(1);
    runs[0]!.done('old');
    expect(await first).toBe('old');
    await settle();
    expect(started).toBe(2);
    runs[1]!.done('new');
    expect(await second).toBe('new');
  });

  it('use a few connections at once, and a failed one gives its place back', async () => {
    const reads = new SlowReads(2);
    const runs = [later(), later(), later()];
    let started = 0;
    const failing = reads.read('/a', async () => { started += 1; await runs[0]!.promise; throw new Error('offline'); });
    void reads.read('/b', () => { started += 1; return runs[1]!.promise; });
    const third = reads.read('/c', () => { started += 1; return runs[2]!.promise; });
    await settle();
    expect(started).toBe(2);
    runs[0]!.done('');
    await expect(failing).rejects.toThrow('offline');
    await settle();
    expect(started).toBe(3);
    runs[2]!.done('c');
    expect(await third).toBe('c');
  });
});
