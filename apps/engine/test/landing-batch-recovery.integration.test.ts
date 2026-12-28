import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixture } from './helpers/landing-fixture';

describe('landing batches (3/3)', () => {
  it('uses individual landings when a hook exists in the default hooks directory', () => {
    const f = fixture();
    try {
      f.branch('first', 'apps/desktop/a.txt', 'a');
      f.branch('second', 'apps/desktop/b.txt', 'b');
      f.write('.git/hooks/post-checkout', '#!/bin/sh\nexit 0\n');
      f.queue(['first', 'second']);
      f.work();
      expect(f.entries().map((entry: { status: string }) => entry.status)).toEqual(['landed', 'landed']);
      expect(f.checks()).toBe(2);
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('does not batch worktrees with different workspace dependencies', () => {
    const f = fixture();
    try {
      f.branch('first', 'apps/desktop/a.txt', 'a');
      f.branch('second', 'apps/desktop/b.txt', 'b');
      fs.mkdirSync(path.join(f.root, 'apps/desktop/node_modules'), { recursive: true });
      fs.mkdirSync(path.join(f.root, '.worktrees/first/apps/desktop/node_modules'), { recursive: true });
      f.queue(['first', 'second']);
      f.work();
      expect(f.entries().map((entry: { status: string }) => entry.status)).toEqual(['landed', 'landed']);
      expect(f.checks()).toBe(2);
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('does not land an unchecked commit made during an individual check', () => {
    const f = fixture();
    try {
      f.branch('first', 'apps/desktop/a.txt', 'a');
      f.queue(['first']);
      f.work({ BATCH_COMMIT_BRANCH: path.join(f.root, '.worktrees/first') });
      expect(f.entries()[0].status).toBe('needs-attention');
      expect(fs.existsSync(path.join(f.root, 'apps/desktop/a.txt'))).toBe(false);
      expect(fs.existsSync(path.join(f.root, 'late.txt'))).toBe(false);
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('refuses to land a different branch checked out in the worktree', () => {
    const f = fixture();
    try {
      f.branch('first', 'apps/desktop/a.txt', 'a');
      f.git(['switch', '-c', 'other'], path.join(f.root, '.worktrees/first'));
      f.queue(['first']);
      f.work();
      expect(f.entries()[0].status).toBe('needs-attention');
      expect(f.checks()).toBe(0);
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('preserves untracked primary files when falling back to individual landings', () => {
    const f = fixture();
    try {
      f.branch('first', 'apps/desktop/a.txt', 'branch');
      f.branch('second', 'apps/desktop/b.txt', 'other');
      f.write('apps/desktop/a.txt', 'untracked');
      f.queue(['first', 'second']);
      f.work();
      expect(f.entries().map((entry: { status: string }) => entry.status)).toEqual(['needs-attention', 'landed']);
      expect(fs.readFileSync(path.join(f.root, 'apps/desktop/a.txt'), 'utf8')).toBe('untracked');
      expect(fs.readFileSync(path.join(f.root, 'apps/desktop/b.txt'), 'utf8')).toBe('other');
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('repeats a failed test file on its own, lands when it passes and records it as flaky', () => {
    const f = fixture();
    try {
      f.branch('first', 'apps/desktop/a.txt', 'a');
      f.queue(['first']);
      f.work({ BATCH_STEP_NAME: 'unit-engine', BATCH_FAIL_TEST: 'once' });
      expect(f.entries()[0], f.logs()).toMatchObject({ status: 'landed', flakes: ['unit-engine test/flaky.test.ts'] });
      expect(f.checkArgs()).toEqual(['all', 'all test/flaky.test.ts']);
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('refuses a landing whose failed test fails again', () => {
    const f = fixture();
    try {
      const base = f.git(['rev-parse', 'main']);
      f.branch('first', 'apps/desktop/a.txt', 'a');
      f.queue(['first']);
      f.work({ BATCH_STEP_NAME: 'unit-engine', BATCH_FAIL_TEST: 'always' });
      expect(f.entries()[0]).toMatchObject({ status: 'failed' });
      expect(f.entries()[0].flakes).toBeUndefined();
      expect(f.git(['rev-parse', 'main'])).toBe(base);
      expect(f.checks()).toBe(2);
    } finally {
      f.cleanup();
    }
  }, 60_000);
});
