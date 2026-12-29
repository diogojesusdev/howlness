import { describe, expect, it, vi } from 'vitest';
import type { ChangeSummary, CheckoutResult, SessionSummary } from '@howlness/protocol';
import { selectBranch, type BranchSelectDeps } from './branchSelect';

const change = (id: string, extra: Partial<ChangeSummary> = {}) => ({ id, name: id, ...extra }) as ChangeSummary;

function setup(checkout: () => Promise<CheckoutResult>, changes: ChangeSummary[] = []) {
  const calls: string[] = [];
  const deps: BranchSelectDeps = {
    scopeId: 's1',
    folderBranch: 'main',
    changes,
    checkout: vi.fn(async () => { calls.push('checkout'); return checkout(); }),
    choose: (id) => calls.push(`choose ${id}`),
    clear: () => calls.push('clear'),
    setSwitching: (branch) => calls.push(`switching ${branch}`),
    refresh: async () => { calls.push('refresh'); },
    toast: (kind) => calls.push(`toast ${kind}`),
    openSession: (id) => calls.push(`open ${id}`),
  };
  return { deps, calls };
}

describe('selectBranch', () => {
  it('clears a shown change when the folder is already on the picked branch', async () => {
    const { deps, calls } = setup(async () => ({ ok: true, branch: 'main' }));
    expect(await selectBranch('main', deps)).toBe('same');
    expect(calls).toEqual(['clear']);
  });

  it('pivots to the change whose own checkout holds the branch, with no checkout', async () => {
    const { deps, calls } = setup(async () => ({ ok: true, branch: 'x' }), [change('a', { folder: '/w/a', branch: 'feat/a' })]);
    expect(await selectBranch('feat/a', deps)).toBe('pivoted');
    expect(calls).toEqual(['choose a']);
  });

  it('switches the folder, then reads the changes again before the views draw', async () => {
    const { deps, calls } = setup(async () => ({ ok: true, branch: 'feat/b' }));
    expect(await selectBranch('feat/b', deps)).toBe('switched');
    expect(calls).toEqual(['switching feat/b', 'checkout', 'clear', 'refresh', 'toast info', 'switching null']);
  });

  it('keeps the shown change when git refuses, and opens the session that holds the files', async () => {
    const { deps, calls } = setup(async () => ({ ok: false, error: 'Your local changes would be overwritten.', session: { id: 'sess' } as SessionSummary }));
    expect(await selectBranch('feat/b', deps)).toBe('refused');
    expect(calls).toEqual(['switching feat/b', 'checkout', 'toast error', 'open sess', 'switching null']);
  });

  it('keeps the shown change when the checkout fails', async () => {
    const { deps, calls } = setup(async () => { throw new Error('offline'); });
    expect(await selectBranch('feat/b', deps)).toBe('failed');
    expect(calls).toEqual(['switching feat/b', 'checkout', 'toast error', 'switching null']);
  });
});
