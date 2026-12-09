import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ChangeRepos, TargetRepo } from '@howlness/protocol';
import { prEntries } from '../../src/features/openspec/env-routes.js';
import { listReviews, readReview, reviewFileName, reviewStaleness } from '../../src/features/openspec/reviews.js';
import { tempDir } from '../helpers/tmp.js';

let folder = '';

beforeEach(() => {
  folder = tempDir('review-docs-');
});

afterEach(() => {
  fs.rmSync(folder, { recursive: true, force: true });
});

const writeAt = (name: string, ms: number) => {
  const file = path.join(folder, name);
  fs.writeFileSync(file, `# Review of ${name}\n`);
  fs.utimesSync(file, ms / 1000, ms / 1000);
};

describe('code-review documents', () => {
  it('names a review after the repo\'s short name', () => {
    expect(reviewFileName('acme/widgets')).toBe('widgets.md');
    expect(reviewFileName('h.example/acme/widgets')).toBe('widgets.md');
    expect(reviewFileName('my store')).toBe('my-store.md');
  });

  it('is out of date when its own repo changed after it (with the checks\' slack), else when any place did', () => {
    const t = 1_700_000_000_000;
    const readings = [{ name: 'acme/widgets', ms: t + 60_000 }, { name: 'acme/api', ms: t - 60_000 }];
    expect(reviewStaleness('widgets', t, readings)).toEqual({ stale: true, changedAt: t + 60_000, sources: ['acme/widgets'] });
    expect(reviewStaleness('api', t, readings)).toEqual({ stale: false, changedAt: t - 60_000, sources: [] });
    expect(reviewStaleness('widgets', t, [{ name: 'acme/widgets', ms: t + 4_000 }]).stale).toBe(false);
    expect(reviewStaleness('other', t, readings).sources).toEqual(['acme/widgets']);
    expect(reviewStaleness('widgets', t, [{ name: 'acme/widgets', ms: null }])).toEqual({ stale: false, changedAt: null, sources: [] });
  });

  it('lists the Markdown files newest first with their staleness, and nothing for a missing folder', async () => {
    const t = 1_700_000_000_000;
    writeAt('widgets.md', t);
    writeAt('api.md', t + 120_000);
    fs.writeFileSync(path.join(folder, 'notes.txt'), 'not a review');
    const listed = await listReviews('add-x', folder, [{ name: 'acme/widgets', ms: t + 60_000 }, { name: 'acme/api', ms: t + 60_000 }]);
    expect(listed.reviews.map((review) => [review.name, review.repo, review.stale])).toEqual([['api.md', 'api', false], ['widgets.md', 'widgets', true]]);
    expect(listed.folder).toBe(folder);
    expect((await listReviews('add-x', path.join(folder, 'missing'), [])).reviews).toEqual([]);
  });

  it('reads one review, refusing names that leave the folder', async () => {
    writeAt('widgets.md', Date.now());
    expect((await readReview(folder, 'widgets.md')).text).toBe('# Review of widgets.md\n');
    await expect(readReview(folder, '../secret.md')).rejects.toMatchObject({ status: 400 });
    await expect(readReview(folder, 'widgets.txt')).rejects.toMatchObject({ status: 400 });
    await expect(readReview(folder, 'gone.md')).rejects.toMatchObject({ status: 404 });
  });
});

describe('the pull requests of a change', () => {
  const pr = (number: number) => ({ number, title: 'x', url: `https://h.example/pr/${number}`, draft: false, state: 'OPEN' });
  const target = (patch: Partial<TargetRepo>): TargetRepo => ({
    name: 'widgets', self: false, source: 'proposal', scopeId: 's2', scopeLabel: 'widgets', host: 'h.example', repo: 'acme/widgets',
    dir: '/wt/widgets', worktree: '/wt/widgets', state: 'ready', current: 'feat/x', changed: 0, note: null, suggest: null, pr: null, ...patch,
  });
  const repos = (patch: Partial<ChangeRepos>): ChangeRepos => ({
    change: 'x', branch: 'feat/x', branchSource: 'default', decided: true,
    store: { current: 'main', host: 'h.example', repo: 'acme/specs', pr: null }, repos: [], missing: 0, ...patch,
  });

  it('lists each target repo\'s PR and the store\'s, naming the ones that cannot be read here', () => {
    const entries = prEntries('/store', repos({
      repos: [target({ pr: pr(5) }), target({ name: 'api', repo: 'acme/api', state: 'missing', dir: null, pr: pr(6) }), target({ name: 'docs', pr: null })],
      store: { current: 'main', host: 'h.example', repo: 'acme/specs', pr: pr(7) },
    }));
    expect(entries.map((entry) => [entry.name, entry.store, entry.pr?.number, !!entry.error])).toEqual([
      ['widgets', false, 5, false], ['api', false, 6, true], ['store', true, 7, true],
    ]);
    expect(entries[2]!.error).toMatch(/on main, not feat\/x/);
  });

  it('reads the store\'s PR in its folder when the store is on the branch, and does not list it twice when it is a target', () => {
    expect(prEntries('/store', repos({ store: { current: 'feat/x', host: 'h', repo: 'acme/specs', pr: pr(7) } }))[0]).toMatchObject({ dir: '/store', error: null });
    const self = prEntries('/store', repos({ repos: [target({ name: 'store', self: true, dir: '/store', pr: pr(7) })], store: { current: 'feat/x', host: 'h', repo: 'acme/specs', pr: pr(7) } }));
    expect(self).toHaveLength(1);
  });
});
