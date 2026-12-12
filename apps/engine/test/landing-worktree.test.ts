import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('landing worktrees', () => {
  it('keeps the worktree and branch after landing, and permits manual removal', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-landing-'));
    const git = (args: string[], cwd = root): string =>
      execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const node = (args: string[]): string =>
      execFileSync(process.execPath, [path.join(root, 'scripts', 'worktree.mjs'), ...args], {
        cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      });

    try {
      git(['init', '-b', 'main']);
      git(['config', 'user.name', 'Landing test']);
      git(['config', 'user.email', 'landing-test@example.invalid']);
      for (const file of ['scripts/worktree.mjs', 'scripts/lib/landing-checks.mjs', 'scripts/lib/landing-deps.mjs']) {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.copyFileSync(path.join(sourceRoot, file), path.join(root, file));
      }
      for (const file of ['package.json', 'apps/engine/src/main.ts', 'apps/desktop/package.json', 'packages/protocol/src/index.ts']) {
        fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        fs.writeFileSync(path.join(root, file), '');
      }
      git(['add', '.']);
      git(['commit', '-m', 'Initial']);

      const worktree = path.join(root, '.worktrees', 'feature');
      git(['worktree', 'add', '-b', 'howl/feature', worktree, 'main']);
      fs.writeFileSync(path.join(worktree, 'change.md'), 'landed\n');
      git(['add', 'change.md'], worktree);
      git(['commit', '-m', 'Add change'], worktree);
      const now = new Date().toISOString();
      fs.writeFileSync(path.join(root, '.worktrees', 'landing-queue.json'), JSON.stringify([{
        id: 'feature-test', slug: 'feature', branch: 'howl/feature', status: 'queued', at: now, queuedAt: now,
      }]));
      fs.writeFileSync(path.join(root, '.worktrees', 'ports.json'), JSON.stringify({ feature: { slot: 1 } }));

      node(['work']);
      const [entry] = JSON.parse(fs.readFileSync(path.join(root, '.worktrees', 'landing-queue.json'), 'utf8'));
      expect(entry.status).toBe('landed');
      expect(entry.teardownSeconds).toBeUndefined();
      expect(fs.readFileSync(path.join(root, 'change.md'), 'utf8').trim()).toBe('landed');
      expect(fs.existsSync(worktree)).toBe(true);
      expect(git(['rev-parse', 'howl/feature'])).toBe(git(['rev-parse', 'main']));
      expect(JSON.parse(fs.readFileSync(path.join(root, '.worktrees', 'ports.json'), 'utf8'))).toHaveProperty('feature');

      node(['remove', 'feature']);
      expect(fs.existsSync(worktree)).toBe(false);
      expect(git(['branch', '--list', 'howl/feature'])).toBe('');
      expect(JSON.parse(fs.readFileSync(path.join(root, '.worktrees', 'ports.json'), 'utf8'))).not.toHaveProperty('feature');
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
  }, 60_000);
});
