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
  it('names the commit and what is uncommitted, and asks a review document to write the commit down', () => {
    const note = codeStateNote('Review', [state('acme/widgets'), state('acme/api', { dirty: 7, dirtyFiles: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts'] })]);
    expect(note).toContain('- acme/widgets: branch feat/x at a1b2c3d, nothing uncommitted.');
    expect(note).toContain('- acme/api: branch feat/x at a1b2c3d, 7 uncommitted files (a.ts, b.ts, c.ts, d.ts, e.ts, and 2 more).');
    expect(note).toContain('`Reviewed: <repo> @ <commit>`');
    expect(note).toContain('in no commit yet');
  });

  it('tells a check of a Checks run to read the uncommitted files and change nothing; the report carries the commit', () => {
    for (const check of ['Code review', 'Code quality', 'Code security', 'E2E Validation']) {
      const note = codeStateNote(check, [state('widgets', { dirty: 1, dirtyFiles: ['a.ts'] })]);
      expect(note).toContain('- widgets: branch feat/x at a1b2c3d, 1 uncommitted file (a.ts).');
      expect(note).toContain('change nothing');
      expect(note).not.toContain('Reviewed:');
      expect(note).not.toContain('name in your answer');
    }
    expect(codeStateNote('Code security', [state('widgets')])).not.toContain('change nothing');
    expect(codeStateNote('Code review', [])).toBe('');
  });

  it('warns a stage that edits code that git cannot tell its edits from the uncommitted work', () => {
    expect(codeStateNote('Apply', [state('widgets', { dirty: 1, dirtyFiles: ['a.ts'] })])).toContain('name in your answer each fix');
    expect(codeStateNote('Apply', [state('widgets')])).not.toContain('name in your answer');
  });

  it('warns only about repos with uncommitted work, never when everything is committed', () => {
    expect(dirtyWarning('Code review', [state('widgets')])).toBeNull();
    expect(dirtyWarning('Code review', [state('widgets', { dirty: 2 })])).toMatch(/widgets \(2 uncommitted files, on a1b2c3d\).*cannot be tied to one/);
    expect(dirtyWarning('Code quality', [state('widgets', { dirty: 1 })])).toMatch(/cannot be tied to one/);
    expect(dirtyWarning('Apply', [state('widgets', { dirty: 1 })])).toMatch(/mix with that work/);
    expect(dirtyWarning('E2E Validation', [state('widgets', { dirty: 2 })])).toMatch(/cannot be tied to one/);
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
    const quality = run('quality', '2026-12-07T10:10:00Z', [state('w')], 'Apply');
    const written = Date.parse('2026-12-07T10:30:00Z');
    expect(runOfReview([early, late, quality], written)?.sessionId).toBe('late');
    expect(runOfReview([early, late], Date.parse('2026-12-07T09:30:00Z'))?.sessionId).toBe('early');
    expect(runOfReview([late], Date.parse('2026-12-07T08:00:00Z'))).toBeNull();
    // E2E Validation's run is the one that wrote its e2e.md, even beside a newer run that writes no document.
    const e2e = run('e2e', '2026-12-07T10:05:00Z', [state('w')], 'E2E Validation');
    expect(runOfReview([early, e2e, quality], written)?.sessionId).toBe('e2e');
  });

  it('keeps the commit of the repo the review is about, and every repo for a delta review', () => {
    const both = run('s', '2026-12-07T10:00:00Z', [state('acme/widgets', { commit: 'aaaaaaa1' }), state('acme/api', { commit: 'bbbbbbb2' })]);
    expect(runForRepo(both, 'widgets-20261207-1000-full').code.map((item) => item.commit)).toEqual(['aaaaaaa1']);
    expect(runForRepo(both, 'delta-20261207-1000-delta').code).toHaveLength(2);
    expect(runForRepo(both, 'unknown').code).toEqual([]);
    expect(runForRepo(run('s', '2026-12-07T10:00:00Z', [state('only')]), 'anything').code).toHaveLength(1);
    // e2e.md covers the whole change, like a delta review.
    expect(runForRepo(both, 'e2e').code).toHaveLength(2);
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

  it('tells the e2e.md run from the review run beside it', async () => {
    const folder = tempDir('code-state-');
    dirs.push(folder);
    writeRun(folder, run('s-review', '2026-12-07T10:00:00.000Z', [state('widgets')]));
    writeRun(folder, run('s-e2e', '2026-12-07T10:10:00.000Z', [state('widgets')], 'E2E Validation'));
    fs.writeFileSync(path.join(folder, 'widgets.md'), '# review\n');
    fs.writeFileSync(path.join(folder, 'e2e.md'), '# E2E\n');
    fs.utimesSync(path.join(folder, 'widgets.md'), new Date('2026-12-07T10:20:00Z'), new Date('2026-12-07T10:20:00Z'));
    fs.utimesSync(path.join(folder, 'e2e.md'), new Date('2026-12-07T10:30:00Z'), new Date('2026-12-07T10:30:00Z'));
    const listing = await listReviews('c', folder, [], readRuns(folder));
    const by = (name: string) => listing.reviews.find((review) => review.name === name)!;
    expect(by('widgets.md').run).toMatchObject({ sessionId: 's-review', stage: 'Code review' });
    expect(by('e2e.md').run).toMatchObject({ sessionId: 's-e2e', stage: 'E2E Validation' });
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
