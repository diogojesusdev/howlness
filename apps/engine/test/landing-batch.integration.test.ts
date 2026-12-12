import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function fixture() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-batch-test-'));
  const root = path.join(parent, 'repo');
  const log = path.join(parent, 'checks.log');
  fs.mkdirSync(root);
  const git = (args: string[], cwd = root): string =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const write = (file: string, text: string, cwd = root) => {
    fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    fs.writeFileSync(path.join(cwd, file), text);
  };
  git(['init', '-b', 'main']);
  git(['config', 'user.name', 'Landing test']);
  git(['config', 'user.email', 'landing-test@example.invalid']);
  git(['config', 'core.autocrlf', 'false']);
  write('.gitignore', '.worktrees/\nnode_modules/\n');
  fs.mkdirSync(path.join(root, 'node_modules'));
  write('scripts/worktree.mjs', fs.readFileSync(path.join(sourceRoot, 'scripts/worktree.mjs'), 'utf8'));
  write('scripts/lib/landing-deps.mjs', fs.readFileSync(path.join(sourceRoot, 'scripts/lib/landing-deps.mjs'), 'utf8'));
  write('scripts/lib/landing-checks.mjs', `
    export const checksFor = () => ({
      label: 'fixture', steps: [{ name: 'fixture', command: 'node', args: ['scripts/fixture-check.mjs'] }]
    });
  `);
  write('scripts/fixture-check.mjs', `
    import fs from 'node:fs';
    import { execFileSync } from 'node:child_process';
    fs.appendFileSync(process.env.BATCH_CHECK_LOG, 'check\\n');
    if (process.env.BATCH_QUEUE_SNAPSHOT) {
      fs.copyFileSync(process.env.BATCH_QUEUE_SNAPSHOT, process.env.BATCH_CHECK_LOG + '.queue');
    }
    const marker = process.env.BATCH_CHECK_LOG + '.once';
    if (!fs.existsSync(marker) && process.env.BATCH_ADVANCE_MAIN) {
      fs.writeFileSync(marker, '');
      const cwd = process.env.BATCH_ADVANCE_MAIN;
      fs.writeFileSync(cwd + '/external.md', 'external');
      execFileSync('git', ['add', 'external.md'], { cwd });
      execFileSync('git', ['commit', '-m', 'External'], { cwd });
    }
    if (!fs.existsSync(marker) && process.env.BATCH_EDIT_BRANCH) {
      fs.writeFileSync(marker, '');
      fs.writeFileSync(process.env.BATCH_EDIT_BRANCH + '/unsaved.txt', 'unsaved');
    }
    if (!fs.existsSync(marker) && process.env.BATCH_COMMIT_BRANCH) {
      fs.writeFileSync(marker, '');
      const cwd = process.env.BATCH_COMMIT_BRANCH;
      fs.writeFileSync(cwd + '/late.txt', 'late');
      execFileSync('git', ['add', 'late.txt'], { cwd });
      execFileSync('git', ['commit', '-m', 'Late change'], { cwd });
    }
    if (fs.existsSync('apps/desktop/bad.txt')) process.exit(1);
  `);
  write('apps/desktop/base.txt', 'base\n');
  git(['add', '.']);
  git(['commit', '-m', 'Initial']);
  const branch = (slug: string, file: string, content: string) => {
    const cwd = path.join(root, '.worktrees', slug);
    git(['worktree', 'add', '-b', `howl/${slug}`, cwd, 'main']);
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(cwd, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    write(file, content, cwd);
    git(['add', file], cwd);
    git(['commit', '-m', slug], cwd);
    return git(['rev-parse', 'HEAD'], cwd);
  };
  const queue = (slugs: string[]) => {
    const now = new Date().toISOString();
    write('.worktrees/landing-queue.json', JSON.stringify(slugs.map((slug) => ({
      id: `${slug}-test`, slug, branch: `howl/${slug}`, status: 'queued', at: now, queuedAt: now,
    }))));
  };
  const work = (extra: Record<string, string> = {}) => execFileSync(process.execPath, [path.join(root, 'scripts/worktree.mjs'), 'work'], {
    cwd: root, encoding: 'utf8', env: { ...process.env, BATCH_CHECK_LOG: log, ...extra }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const entries = () => JSON.parse(fs.readFileSync(path.join(root, '.worktrees/landing-queue.json'), 'utf8'));
  const checks = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').length : 0;
  const checkSnapshot = () => JSON.parse(fs.readFileSync(`${log}.queue`, 'utf8'));
  const cleanup = () => {
    for (const slug of fs.readdirSync(path.join(root, '.worktrees'))) {
      const link = path.join(root, '.worktrees', slug, 'node_modules');
      if (!fs.existsSync(link)) continue;
      try { fs.unlinkSync(link); } catch { fs.rmdirSync(link); }
    }
    fs.rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  const logs = () => {
    const dir = path.join(root, '.worktrees/logs');
    return fs.existsSync(dir) ? fs.readdirSync(dir).map((name) => `${name}: ${fs.readFileSync(path.join(dir, name), 'utf8').slice(-600)}`).join('\n') : 'no landing logs';
  };
  return { root, git, write, branch, queue, work, entries, checks, checkSnapshot, logs, cleanup };
}

describe('landing batches', () => {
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
});
