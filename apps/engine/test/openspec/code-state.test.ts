import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChangeReviewRun, ReviewCodeState } from '@howlness/protocol';
import { codeStateNote, describeCommit, dirtyWarning, readRuns, repoOfReview, runForRepo, runOfReview, writeRun } from '../../src/features/openspec/codeState.js';
import { listReviews } from '../../src/features/openspec/reviews.js';
import { tempDir } from '../helpers/tmp.js';

const state = (name: string, extra: Partial<ReviewCodeState> = {}): ReviewCodeState => ({
  name, branch: 'feat/x', commit: 'a1b2c3d4e5f6', dirty: 0, dirtyFiles: [], ...extra,
});
const run = (sessionId: string, startedAt: string, code: ReviewCodeState[], stage = 'Code review'): ChangeReviewRun => ({ sessionId, stage, startedAt, code });

describe('the code state a check starts on', () => {
  it('names the commit and what is uncommitted, and asks a review to write the commit down', () => {
    const note = codeStateNote('Code review', [state('acme/widgets'), state('acme/api', { dirty: 7, dirtyFiles: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts'] })]);
    expect(note).toContain('- acme/widgets: branch feat/x at a1b2c3d, nothing uncommitted.');
    expect(note).toContain('- acme/api: branch feat/x at a1b2c3d, 7 uncommitted files (a.ts, b.ts, c.ts, d.ts, e.ts, and 2 more).');
    expect(note).toContain('`Reviewed: <repo> @ <commit>`');
    expect(note).toContain('in no commit yet');
  });

  it('warns a quality run that git cannot tell its fixes from the uncommitted work', () => {
    expect(codeStateNote('Code quality', [state('widgets', { dirty: 1, dirtyFiles: ['a.ts'] })])).toContain('name in your answer each fix');
    expect(codeStateNote('Code quality', [state('widgets')])).not.toContain('name in your answer');
    expect(codeStateNote('Code review', [])).toBe('');
  });

  it('warns only about repos with uncommitted work, never when everything is committed', () => {
    expect(dirtyWarning('Code review', [state('widgets')])).toBeNull();
    expect(dirtyWarning('Code review', [state('widgets', { dirty: 2 })])).toMatch(/widgets \(2 uncommitted files, on a1b2c3d\).*cannot be tied to one/);
    expect(dirtyWarning('Code quality', [state('widgets', { dirty: 1 })])).toMatch(/mix with that work/);
  });

  it('writes a commit with its uncommitted files', () => {
    expect(describeCommit(state('w'))).toBe('a1b2c3d');
    expect(describeCommit(state('w', { dirty: 1 }))).toBe('a1b2c3d + 1 uncommitted file');
    expect(describeCommit(state('w', { commit: null }))).toBe('no commit');
  });
});

describe('which run wrote a review', () => {
  it('is the newest review run that had started when the file was written', () => {
    const early = run('early', '2026-12-07T09:00:00Z', [state('w')]);
    const late = run('late', '2026-12-07T10:00:00Z', [state('w')]);
    const quality = run('quality', '2026-12-07T10:10:00Z', [state('w')], 'Code quality');
    const written = Date.parse('2026-12-07T10:30:00Z');
    expect(runOfReview([early, late, quality], written)?.sessionId).toBe('late');
    expect(runOfReview([early, late], Date.parse('2026-12-07T09:30:00Z'))?.sessionId).toBe('early');
    expect(runOfReview([late], Date.parse('2026-12-07T08:00:00Z'))).toBeNull();
  });

  it('keeps the commit of the repo the review is about, and every repo for a delta review', () => {
    const both = run('s', '2026-12-07T10:00:00Z', [state('acme/widgets', { commit: 'aaaaaaa1' }), state('acme/api', { commit: 'bbbbbbb2' })]);
    expect(runForRepo(both, 'widgets-20261207-1000-full').code.map((item) => item.commit)).toEqual(['aaaaaaa1']);
    expect(runForRepo(both, 'delta-20261207-1000-delta').code).toHaveLength(2);
    expect(runForRepo(both, 'unknown').code).toEqual([]);
    expect(runForRepo(run('s', '2026-12-07T10:00:00Z', [state('only')]), 'anything').code).toHaveLength(1);
    expect(repoOfReview('widgets-20261207-1000-full')).toBe('widgets');
    expect(repoOfReview('widgets')).toBe('widgets');
  });
});

describe('run records beside the review documents', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it('are written per session, read back, and never listed as a review', async () => {
    const folder = tempDir('code-state-');
    dirs.push(folder);
    writeRun(folder, run('s-1', '2026-12-07T10:00:00.000Z', [state('widgets', { dirty: 2, dirtyFiles: ['a.ts', 'b.ts'] })]));
    fs.writeFileSync(path.join(folder, 'widgets.md'), '# review\n');
    fs.utimesSync(path.join(folder, 'widgets.md'), new Date('2026-12-07T10:20:00Z'), new Date('2026-12-07T10:20:00Z'));
    const runs = readRuns(folder);
    expect(runs).toHaveLength(1);
    const listing = await listReviews('c', folder, [], runs, [state('widgets', { commit: 'ffffffff' })]);
    expect(listing.reviews.map((review) => review.name)).toEqual(['widgets.md']);
    expect(listing.reviews[0]!.run).toMatchObject({ sessionId: 's-1', code: [{ name: 'widgets', commit: 'a1b2c3d4e5f6', dirty: 2 }] });
    expect(listing.code?.[0]?.commit).toBe('ffffffff');
  });

  it('ignore a record that does not read', () => {
    const folder = tempDir('code-state-');
    dirs.push(folder);
    fs.mkdirSync(path.join(folder, '.runs'));
    fs.writeFileSync(path.join(folder, '.runs', 'bad.json'), '{nope');
    expect(readRuns(folder)).toEqual([]);
    expect(readRuns(path.join(folder, 'missing'))).toEqual([]);
  });
});
