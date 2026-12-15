import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixture } from './helpers/landing-fixture';

describe('landing batches (1/3)', () => {
  it('checks compatible branches once and lands their combined tree without changing source worktrees', () => {
    const f = fixture();
    try {
      const a = f.branch('first', 'apps/desktop/a.txt', 'a');
      const b = f.branch('second', 'apps/desktop/b.txt', 'b');
      f.queue(['first', 'second']);
      f.work({ BATCH_QUEUE_SNAPSHOT: path.join(f.root, '.worktrees/landing-queue.json') });
      expect(f.entries().map((entry: { status: string }) => entry.status)).toEqual(['landed', 'landed']);
      expect(f.checks(), f.logs()).toBe(1);
      expect(f.checkSnapshot().map((entry: { status: string }) => entry.status)).toEqual(['running', 'running']);
      expect(fs.readFileSync(path.join(f.root, 'apps/desktop/a.txt'), 'utf8')).toBe('a');
      expect(fs.readFileSync(path.join(f.root, 'apps/desktop/b.txt'), 'utf8')).toBe('b');
      expect(f.git(['rev-parse', 'howl/first'])).toBe(a);
      expect(f.git(['rev-parse', 'howl/second'])).toBe(b);
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('falls back to separate landings when the combined test fails', () => {
    const f = fixture();
    try {
      f.branch('bad', 'apps/desktop/bad.txt', 'bad');
      f.branch('good', 'apps/desktop/good.txt', 'good');
      f.queue(['bad', 'good']);
      f.work();
      expect(f.entries().map((entry: { status: string }) => entry.status)).toEqual(['failed', 'landed']);
      expect(f.checks(), f.logs()).toBe(3);
      expect(fs.existsSync(path.join(f.root, 'apps/desktop/bad.txt'))).toBe(false);
      expect(fs.readFileSync(path.join(f.root, 'apps/desktop/good.txt'), 'utf8')).toBe('good');
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('falls back on a conflict without losing either branch', () => {
    const f = fixture();
    try {
      const a = f.branch('first', 'apps/desktop/base.txt', 'first\n');
      const b = f.branch('second', 'apps/desktop/base.txt', 'second\n');
      f.queue(['first', 'second']);
      f.work();
      expect(f.entries().map((entry: { status: string }) => entry.status)).toEqual(['landed', 'needs-attention']);
      expect(fs.readFileSync(path.join(f.root, 'apps/desktop/base.txt'), 'utf8')).toBe('first\n');
      expect(f.git(['rev-parse', 'howl/first'])).toBe(a);
      expect(f.git(['rev-parse', 'howl/second'])).toBe(b);
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('falls back safely when main moves during verification', () => {
    const f = fixture();
    try {
      f.branch('first', 'apps/desktop/a.txt', 'a');
      f.branch('second', 'apps/desktop/b.txt', 'b');
      f.queue(['first', 'second']);
      f.work({ BATCH_ADVANCE_MAIN: f.root });
      expect(f.entries().map((entry: { status: string }) => entry.status)).toEqual(['landed', 'landed']);
      expect(fs.readFileSync(path.join(f.root, 'external.md'), 'utf8')).toBe('external');
      expect(fs.readFileSync(path.join(f.root, 'apps/desktop/a.txt'), 'utf8')).toBe('a');
      expect(fs.readFileSync(path.join(f.root, 'apps/desktop/b.txt'), 'utf8')).toBe('b');
      expect(f.checks()).toBe(3);
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('does not land a worktree edited while the batch is checked', () => {
    const f = fixture();
    try {
      f.branch('first', 'apps/desktop/a.txt', 'a');
      f.branch('second', 'apps/desktop/b.txt', 'b');
      f.queue(['first', 'second']);
      const worktree = path.join(f.root, '.worktrees/first');
      f.work({ BATCH_EDIT_BRANCH: worktree });
      expect(f.entries().map((entry: { status: string }) => entry.status)).toEqual(['failed', 'landed']);
      expect(fs.readFileSync(path.join(worktree, 'unsaved.txt'), 'utf8')).toBe('unsaved');
      expect(fs.existsSync(path.join(f.root, 'apps/desktop/a.txt'))).toBe(false);
      expect(fs.readFileSync(path.join(f.root, 'apps/desktop/b.txt'), 'utf8')).toBe('b');
    } finally {
      f.cleanup();
    }
  }, 60_000);
});
