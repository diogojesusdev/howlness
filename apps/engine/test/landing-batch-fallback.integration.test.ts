import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixture } from './helpers/landing-fixture';

describe('landing batches (2/3)', () => {
  it('recovers a batch that moved main before its worker stopped', () => {
    const f = fixture();
    try {
      const base = f.git(['rev-parse', 'main']);
      const first = f.branch('first', 'apps/desktop/a.txt', 'a');
      const second = f.branch('second', 'apps/desktop/b.txt', 'b');
      f.queue(['first', 'second']);
      f.git(['cherry-pick', first]);
      const firstLanded = f.git(['rev-parse', 'main']);
      f.git(['cherry-pick', second]);
      const head = f.git(['rev-parse', 'main']);
      const entries = f.entries();
      const ids = entries.map((entry: { id: string }) => entry.id);
      for (const [index, entry] of entries.entries()) {
        Object.assign(entry, { status: 'running', batch: { base, head, sha: index === 0 ? firstLanded : head, ids } });
      }
      f.write('.worktrees/landing-queue.json', JSON.stringify(entries));
      f.work();
      expect(f.entries().map((entry: { status: string }) => entry.status)).toEqual(['landed', 'landed']);
      expect(f.git(['rev-parse', 'main'])).toBe(head);
      expect(f.checks()).toBe(0);
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('requeues an interrupted batch when main was not moved', () => {
    const f = fixture();
    try {
      const base = f.git(['rev-parse', 'main']);
      const head = f.branch('first', 'apps/desktop/a.txt', 'a');
      f.branch('second', 'apps/desktop/b.txt', 'b');
      f.queue(['first', 'second']);
      const entries = f.entries();
      const ids = entries.map((entry: { id: string }) => entry.id);
      for (const entry of entries) Object.assign(entry, { status: 'running', batch: { base, head, sha: head, ids } });
      f.write('.worktrees/landing-queue.json', JSON.stringify(entries));
      f.work();
      expect(f.entries().map((entry: { status: string }) => entry.status)).toEqual(['landed', 'landed']);
      expect(f.checks()).toBe(1);
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('requires attention rather than replaying a batch after an unrelated main change', () => {
    const f = fixture();
    try {
      const base = f.git(['rev-parse', 'main']);
      const head = f.branch('first', 'apps/desktop/a.txt', 'a');
      f.branch('second', 'apps/desktop/b.txt', 'b');
      f.queue(['first', 'second']);
      const entries = f.entries();
      const ids = entries.map((entry: { id: string }) => entry.id);
      for (const entry of entries) Object.assign(entry, { status: 'running', batch: { base, head, sha: head, ids } });
      f.write('.worktrees/landing-queue.json', JSON.stringify(entries));
      f.write('external.md', 'external');
      f.git(['add', 'external.md']);
      f.git(['commit', '-m', 'External']);
      const changedMain = f.git(['rev-parse', 'main']);
      f.work();
      expect(f.entries().map((entry: { status: string }) => entry.status)).toEqual(['needs-attention', 'needs-attention']);
      expect(f.git(['rev-parse', 'main'])).toBe(changedMain);
      expect(f.checks()).toBe(0);
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('does not batch dependency manifest changes', () => {
    const f = fixture();
    try {
      f.branch('dependencies', 'apps/desktop/package.json', '{}');
      f.branch('good', 'apps/desktop/good.txt', 'good');
      f.queue(['dependencies', 'good']);
      f.work();
      expect(f.entries().map((entry: { status: string }) => entry.status)).toEqual(['needs-attention', 'landed']);
      expect(f.checks()).toBe(1);
      expect(fs.existsSync(path.join(f.root, 'apps/desktop/package.json'))).toBe(false);
    } finally {
      f.cleanup();
    }
  }, 60_000);

  it('uses individual landings when Git hooks are configured', () => {
    const f = fixture();
    try {
      f.git(['config', 'core.hooksPath', path.join(f.root, '.hooks')]);
      f.branch('first', 'apps/desktop/a.txt', 'a');
      f.branch('second', 'apps/desktop/b.txt', 'b');
      f.queue(['first', 'second']);
      f.work();
      expect(f.entries().map((entry: { status: string }) => entry.status)).toEqual(['landed', 'landed']);
      expect(f.checks()).toBe(2);
    } finally {
      f.cleanup();
    }
  }, 60_000);
});
