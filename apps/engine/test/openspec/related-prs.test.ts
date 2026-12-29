import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import type { PrStanding } from '../../src/github.js';
import { openspecBridge, TurnTracker } from '../../src/features/openspec/tools.js';
import type { StageRunner } from '../../src/features/openspec/runner.js';
import { OpenSpecState, sanitizeScopeSettings } from '../../src/features/openspec/state.js';
import {
  MAX_RELATED_PRS, parseRelatedPr, readRelatedPr, RelatedPrTracker, relatedPrsText, sanitizeRelatedPrs, type RelatedPrSources,
} from '../../src/features/openspec/related-prs.js';
import { tempDir } from '../helpers/tmp.js';
import { copyFixture } from './fixtures.js';

/**
 * The Related PRs section: the other pull requests a change depends on. The list is saved per change, the user and
 * agents add and remove entries, and each entry's state (approvals, behind its base, merged) is read from GitHub.
 */
const standing = (patch: Partial<PrStanding> = {}): PrStanding => ({
  number: 7, title: 'Add the pricing client', url: 'https://github.com/acme/lib/pull/7', state: 'OPEN', draft: false,
  base: 'main', approvals: 1, behindBy: 0, conflict: false, ...patch,
});

function sources(by: Record<number, PrStanding | Error>, required: number | null = 2): RelatedPrSources & { reads: number[] } {
  const reads: number[] = [];
  return {
    reads,
    standing: async (_host, _repo, number) => {
      reads.push(number);
      const value = by[number];
      if (!value) throw new Error('Not Found');
      if (value instanceof Error) throw value;
      return value;
    },
    requiredApprovals: async () => ({ count: required, readable: true }),
  };
}

let dir = '';
beforeEach(() => {
  dir = tempDir('related-prs-');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('parsing a pull request reference', () => {
  it('reads a URL, host/owner/repo#N and owner/repo#N on the default host', () => {
    const expected = { host: 'github.com', repo: 'acme/lib', number: 7 };
    expect(parseRelatedPr('https://GitHub.com/acme/lib/pull/7/files', null)).toEqual(expected);
    expect(parseRelatedPr('github.com/acme/lib#7', null)).toEqual(expected);
    expect(parseRelatedPr('acme/lib#7', 'github.com')).toEqual(expected);
    expect(parseRelatedPr('acme/lib#7', null)).toBeNull();
    expect(parseRelatedPr('acme/lib', 'github.com')).toBeNull();
    expect(parseRelatedPr('acme/lib#0', 'github.com')).toBeNull();
  });

  it('keeps only valid, unique refs of well-named changes when it loads a saved list', () => {
    expect(sanitizeRelatedPrs({
      mine: [{ host: 'GitHub.com', repo: 'acme/lib', number: 7 }, { host: 'github.com', repo: 'ACME/lib', number: '7', agent: true }, { host: 'github.com', repo: 'acme/lib', number: '8', agent: true }, { host: 'x', repo: 'nope', number: 1 }, { host: 'github.com', repo: 'a/b', number: -1 }],
      empty: [],
      '../evil': [{ host: 'github.com', repo: 'a/b', number: 1 }],
    })).toEqual({ mine: [{ host: 'github.com', repo: 'acme/lib', number: 7 }, { host: 'github.com', repo: 'acme/lib', number: 8, agent: true }] });
  });
});

describe('saving the list', () => {
  it('persists per change across restarts and drops the list of a change that is gone', () => {
    const state = new OpenSpecState({ dir: () => dir });
    state.setRelatedPrs('scope_a', 'mine', [{ host: 'github.com', repo: 'acme/lib', number: 7 }]);
    state.setRelatedPrs('scope_a', 'other', [{ host: 'github.com', repo: 'acme/lib', number: 8 }]);
    const again = new OpenSpecState({ dir: () => dir });
    expect(again.relatedPrs('scope_a', 'mine')).toEqual([{ host: 'github.com', repo: 'acme/lib', number: 7 }]);
    expect(again.relatedPrs('scope_a', 'unknown')).toEqual([]);
    // Another save keeps them: the settings are one file.
    again.setSkill('Apply', 'my-apply');
    expect(new OpenSpecState({ dir: () => dir }).relatedPrs('scope_a', 'other')).toHaveLength(1);

    again.pruneChangeRepos('scope_a', new Set(['mine']));
    expect(new OpenSpecState({ dir: () => dir }).relatedPrs('scope_a', 'other')).toEqual([]);
    expect(new OpenSpecState({ dir: () => dir }).relatedPrs('scope_a', 'mine')).toHaveLength(1);

    again.setRelatedPrs('scope_a', 'mine', []);
    expect(sanitizeScopeSettings(JSON.parse(fs.readFileSync(`${dir}/scope_a.json`, 'utf8')))).not.toHaveProperty('relatedPrs');
  });
});

describe('the state of a tracked pull request', () => {
  const ref = { host: 'github.com', repo: 'acme/lib', number: 7 };

  it('shows approvals against the required count and how far an open PR is behind its base', async () => {
    const state = await readRelatedPr(ref, sources({ 7: standing({ approvals: 1, behindBy: 3 }) }, 2));
    expect(state).toMatchObject({ state: 'OPEN', approvals: 1, requiredApprovals: 2, behindBy: 3, error: null, title: 'Add the pricing client' });
    expect(state.approval?.text).toBe('Approved 1/2');
    expect((await readRelatedPr(ref, sources({ 7: standing({ behindBy: 0 }) }))).behindBy).toBe(0);
  });

  it('has no approval flag, behind count or conflict once the PR is merged or closed', async () => {
    for (const closed of ['MERGED', 'CLOSED'] as const) {
      const state = await readRelatedPr(ref, sources({ 7: standing({ state: closed, behindBy: 4, conflict: true }) }));
      expect(state).toMatchObject({ state: closed, behindBy: null, approval: null, requiredApprovals: null, conflict: null });
    }
  });

  it('carries the merge conflict of an open PR, and no answer at all for a read that failed', async () => {
    expect((await readRelatedPr(ref, sources({ 7: standing({ conflict: true }) }))).conflict).toBe(true);
    // GitHub says UNKNOWN until it has worked mergeability out: that is not a clean merge, and not a conflict either.
    expect((await readRelatedPr(ref, sources({ 7: standing() }))).conflict).toBe(false);
    expect((await readRelatedPr(ref, sources({ 7: new Error('boom') }))).conflict).toBeNull();
  });

  it('turns a failed read into an error on the row, and a missing admin right into the plain count', async () => {
    expect(await readRelatedPr(ref, sources({ 7: new Error('gh: rate limited\nmore') }))).toMatchObject({ error: 'gh: rate limited', state: null, title: null, url: 'https://github.com/acme/lib/pull/7' });
    const noRules = { ...sources({ 7: standing({ approvals: 1 }) }), requiredApprovals: async () => { throw new Error('403'); } };
    const state = await readRelatedPr(ref, noRules);
    expect(state).toMatchObject({ error: null, requiredApprovals: null, requiredApprovalsKnown: false });
    expect(state.approval?.text).toMatch(/1 approval/i);
    // A protected branch whose classic protection could not be read: unknown, not "none required".
    const protectedUnreadable = { ...sources({ 7: standing({ approvals: 2 }) }), requiredApprovals: async () => ({ count: null, readable: false }) };
    expect(await readRelatedPr(ref, protectedUnreadable)).toMatchObject({ requiredApprovals: null, requiredApprovalsKnown: false });
  });
});

describe('RelatedPrTracker', () => {
  it('adds once, marks agent entries, and refuses a PR that cannot be read', async () => {
    const tracker = new RelatedPrTracker({ state: new OpenSpecState({ dir: () => dir }), sources: sources({ 7: standing(), 8: standing({ number: 8 }) }) });
    await tracker.add('scope_a', 'mine', { host: 'github.com', repo: 'acme/lib', number: 7 });
    await tracker.add('scope_a', 'mine', { host: 'GitHub.com', repo: 'acme/lib', number: 7 }, 'agent');
    await tracker.add('scope_a', 'mine', { host: 'github.com', repo: 'acme/lib', number: 8 }, 'agent');
    expect(tracker.list('scope_a', 'mine')).toEqual([{ host: 'github.com', repo: 'acme/lib', number: 7 }, { host: 'github.com', repo: 'acme/lib', number: 8, agent: true }]);
    await expect(tracker.add('scope_a', 'mine', { host: 'github.com', repo: 'acme/lib', number: 99 })).rejects.toMatchObject({ status: 404 });
    await expect(tracker.add('scope_a', 'mine', { host: 'github.com', repo: 'nope' })).rejects.toMatchObject({ status: 400 });
    expect(tracker.list('scope_a', 'mine')).toHaveLength(2);
    expect((await tracker.read('scope_a', 'mine')).prs.map((pr) => pr.number)).toEqual([7, 8]);
  });

  it('lets an agent remove only what an agent added, and the user anything', async () => {
    const tracker = new RelatedPrTracker({ state: new OpenSpecState({ dir: () => dir }), sources: sources({ 7: standing(), 8: standing({ number: 8 }) }) });
    await tracker.add('scope_a', 'mine', { host: 'github.com', repo: 'acme/lib', number: 7 });
    await tracker.add('scope_a', 'mine', { host: 'github.com', repo: 'acme/lib', number: 8 }, 'agent');
    expect(tracker.remove('scope_a', 'mine', { host: 'github.com', repo: 'acme/lib', number: 7 }, 'agent')).toEqual({ removed: false, kept: true });
    expect(tracker.remove('scope_a', 'mine', { host: 'github.com', repo: 'acme/lib', number: 8 }, 'agent')).toEqual({ removed: true });
    expect(tracker.remove('scope_a', 'mine', { host: 'github.com', repo: 'acme/lib', number: 8 })).toEqual({ removed: false });
    expect(tracker.remove('scope_a', 'mine', { host: 'github.com', repo: 'acme/lib', number: 7 })).toEqual({ removed: true });
    expect(tracker.list('scope_a', 'mine')).toEqual([]);
  });

  it('stops at the maximum', async () => {
    const all: Record<number, PrStanding> = {};
    for (let n = 1; n <= MAX_RELATED_PRS + 1; n += 1) all[n] = standing({ number: n });
    const tracker = new RelatedPrTracker({ state: new OpenSpecState({ dir: () => dir }), sources: sources(all) });
    for (let n = 1; n <= MAX_RELATED_PRS; n += 1) await tracker.add('scope_a', 'mine', { host: 'github.com', repo: 'acme/lib', number: n });
    await expect(tracker.add('scope_a', 'mine', { host: 'github.com', repo: 'acme/lib', number: MAX_RELATED_PRS + 1 })).rejects.toMatchObject({ status: 409 });
  });
});

describe('the text agents read', () => {
  it('lists each PR with its state, and nothing when none is tracked', async () => {
    expect(relatedPrsText([])).toBe('');
    const open = await readRelatedPr({ host: 'github.com', repo: 'acme/lib', number: 7 }, sources({ 7: standing({ behindBy: 3 }) }));
    const merged = await readRelatedPr({ host: 'github.com', repo: 'acme/lib', number: 8 }, sources({ 8: standing({ number: 8, state: 'MERGED' }) }));
    const broken = await readRelatedPr({ host: 'github.com', repo: 'acme/lib', number: 9 }, sources({ 9: new Error('boom') }));
    const text = relatedPrsText([open, merged, broken]);
    expect(text).toContain('[acme/lib#7](https://github.com/acme/lib/pull/7 "Add the pricing client"): open');
    expect(text).toContain('3 behind main');
    expect(text).toMatch(/: merged$/m);
    expect(text).toContain('could not be read (boom)');
  });

  it('says which base an open PR conflicts with, before anything else about it', async () => {
    const conflicting = await readRelatedPr({ host: 'github.com', repo: 'acme/lib', number: 7 }, sources({ 7: standing({ conflict: true, base: 'develop', behindBy: 2 }) }));
    const line = relatedPrsText([conflicting]).split('\n')[1]!;
    expect(line).toContain(': open · conflicts with develop · Approved 1/2 · 2 behind develop');
    // A PR that is not open says nothing about merges it can no longer have.
    const merged = await readRelatedPr({ host: 'github.com', repo: 'acme/lib', number: 8 }, sources({ 8: standing({ number: 8, state: 'MERGED', conflict: true }) }));
    expect(relatedPrsText([merged])).not.toContain('conflicts');
  });
});

describe('the agent tools', () => {
  let store = '';
  let scope: Scope;
  let notified: string[];

  beforeEach(() => {
    store = copyFixture('tdd-store');
    scope = {
      id: 'f-store', kind: 'folder', label: 'store', path: store, addedAt: '',
      openspec: { root: store, storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: null },
    };
    notified = [];
  });
  afterEach(() => {
    fs.rmSync(store, { recursive: true, force: true });
  });

  const bridge = () => openspecBridge({
    runner: { rootOf: (_scope: unknown, root: string) => root } as unknown as StageRunner,
    turns: new TurnTracker(),
    scope: () => scope,
    sessionId: 'applier',
    change: 'harden-auth',
    related: {
      tracker: new RelatedPrTracker({ state: new OpenSpecState({ dir: () => dir }), sources: sources({ 7: standing() }) }),
      notify: (change) => notified.push(change),
    },
  });

  it('adds and removes a PR of the current change, telling the UI each time', async () => {
    const tools = bridge();
    const added = await tools.relatedPrAdd!({ pr: 'https://github.com/acme/lib/pull/7' });
    expect(added).toContain('Now tracking acme/lib#7');
    expect(added).toContain('Related pull requests this change depends on');
    expect(await tools.relatedPrAdd!({ pr: 'https://github.com/acme/lib/pull/7' })).toContain('already tracked');
    expect(await tools.relatedPrAdd!({ pr: 'https://github.com/acme/lib/pull/99' })).toMatch(/^Not added: .*could not be read/);
    expect(await tools.relatedPrAdd!({ pr: 'not a pr' })).toMatch(/^Not changed: .*is not a pull request/);
    expect(await tools.relatedPrAdd!({ pr: 'github.com/acme/lib#7', change: 'no-such-change' })).toMatch(/^Not changed/);
    expect(await tools.relatedPrRemove!({ pr: 'github.com/acme/lib#7' })).toContain('Stopped tracking acme/lib#7');
    expect(notified).toEqual(['harden-auth', 'harden-auth', 'harden-auth']);
  });
});
