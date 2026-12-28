import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

/** A throwaway repo with queued worktrees, shared by the landing-batch test files. */
export function fixture() {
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
  // The real module sits beside the stub, so the hook rules a batch obeys are the ones that ship.
  write('scripts/lib/landing-checks-real.mjs', fs.readFileSync(path.join(sourceRoot, 'scripts/lib/landing-checks.mjs'), 'utf8'));
  write('scripts/lib/landing-checks.mjs', `
    export { failedTestFile, landingHooks, retryOf } from './landing-checks-real.mjs';
    export const checksFor = () => ({
      label: 'fixture', steps: [{ name: process.env.BATCH_STEP_NAME ?? 'fixture', command: 'node', args: ['scripts/fixture-check.mjs', 'all'] }]
    });
    export const testWorkers = () => ({});
  `);
  write('scripts/fixture-check.mjs', `
    import fs from 'node:fs';
    import { execFileSync } from 'node:child_process';
    fs.appendFileSync(process.env.BATCH_CHECK_LOG, 'check ' + process.argv.slice(2).join(' ') + '\\n');
    // Fails as a vitest suite does: the first run only (a flake), or every run.
    if (process.env.BATCH_FAIL_TEST === 'always' || (process.env.BATCH_FAIL_TEST === 'once' && process.argv.length === 3)) {
      console.log(' FAIL  test/flaky.test.ts > sometimes');
      process.exit(1);
    }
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
  const checkArgs = () => fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => line.replace(/^check /, ''));
  const checkSnapshot = () => JSON.parse(fs.readFileSync(`${log}.queue`, 'utf8'));
  const cleanup = () => {
    for (const slug of fs.readdirSync(path.join(root, '.worktrees'))) {
      const link = path.join(root, '.worktrees', slug, 'node_modules');
      if (!fs.existsSync(link)) continue;
      try { fs.unlinkSync(link); } catch { fs.rmdirSync(link); }
    }
    fs.rmSync(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  };
  const logs = () => {
    const dir = path.join(root, '.worktrees/logs');
    return fs.existsSync(dir) ? fs.readdirSync(dir).map((name) => `${name}: ${fs.readFileSync(path.join(dir, name), 'utf8').slice(-600)}`).join('\n') : 'no landing logs';
  };
  return { root, git, write, branch, queue, work, entries, checks, checkArgs, checkSnapshot, logs, cleanup };
}

