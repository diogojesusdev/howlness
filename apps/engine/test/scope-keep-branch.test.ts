import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ScopeStore } from '../src/scopes.js';
import { removeTempDir, tempDir } from './helpers/tmp.js';

/** Real repositories: a bare "origin", the scope's clone of it and a second clone that plays "someone else pushing". */
describe('a session start keeps the branch the clone is on', () => {
  const saved = process.env.HOWLNESS_DATA_DIR;
  let root = '';
  let origin = '';
  let other = '';
  let store: ScopeStore;
  let scope: ReturnType<ScopeStore['add']>;

  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();
  const commit = (cwd: string, file: string, text: string) => {
    fs.writeFileSync(path.join(cwd, file), text);
    git(cwd, 'add', '-A');
    git(cwd, '-c', 'user.email=dev@example.com', '-c', 'user.name=dev', 'commit', '-qm', `change ${file}`);
  };

  beforeAll(() => {
    root = tempDir('scope-keep-branch-');
    process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.HOWLNESS_DATA_DIR; else process.env.HOWLNESS_DATA_DIR = saved;
    removeTempDir(root);
  });

  beforeEach(() => {
    fs.rmSync(path.join(root, 'data'), { recursive: true, force: true });
    fs.rmSync(path.join(root, 'origin.git'), { recursive: true, force: true });
    fs.rmSync(path.join(root, 'other'), { recursive: true, force: true });
    origin = path.join(root, 'origin.git');
    other = path.join(root, 'other');
    git(root, 'init', '-q', '--bare', '-b', 'main', origin);
    git(root, 'clone', '-q', origin, other);
    git(other, 'checkout', '-q', '-b', 'main');
    commit(other, 'README.md', '# demo\n');
    git(other, 'push', '-q', 'origin', 'main');
    git(other, 'checkout', '-q', '-b', 'feat/login');
    commit(other, 'login.md', 'login\n');
    git(other, 'push', '-q', 'origin', 'feat/login');
    git(other, 'checkout', '-q', 'main');
    store = new ScopeStore();
    scope = store.add({ kind: 'repo', host: 'github.com', repo: 'o/demo' });
    git(root, 'clone', '-q', origin, scope.path);
  });

  it('leaves a clean clone on its own branch and fast-forwards it to its upstream', async () => {
    git(scope.path, 'checkout', '-q', 'feat/login');
    git(other, 'checkout', '-q', 'feat/login');
    commit(other, 'login2.md', 'more\n');
    git(other, 'push', '-q', 'origin', 'feat/login');
    const head = git(other, 'rev-parse', 'HEAD');

    expect(await store.ensureCwd(scope)).toBe(scope.path);

    expect(git(scope.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('feat/login');
    expect(git(scope.path, 'rev-parse', 'HEAD')).toBe(head);
  });

  it('still fast-forwards a clean clone that is on the default branch', async () => {
    commit(other, 'next.md', 'next\n');
    git(other, 'push', '-q', 'origin', 'main');

    await store.ensureCwd(scope);

    expect(git(scope.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    expect(git(scope.path, 'rev-parse', 'HEAD')).toBe(git(other, 'rev-parse', 'HEAD'));
  });

  it('leaves a detached or a dirty clone where it is', async () => {
    git(scope.path, 'checkout', '-q', '--detach', 'origin/feat/login');
    await store.ensureCwd(scope);
    expect(git(scope.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('HEAD');

    git(scope.path, 'checkout', '-q', 'feat/login');
    fs.writeFileSync(path.join(scope.path, 'login.md'), 'edited\n');
    await store.ensureCwd(scope);
    expect(git(scope.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('feat/login');
    expect(fs.readFileSync(path.join(scope.path, 'login.md'), 'utf8')).toBe('edited\n');
  });

  it('cuts a session worktree from the default branch without switching the clone', async () => {
    git(scope.path, 'checkout', '-q', 'feat/login');

    const made = await store.ensureWorktree(scope, 'Add logout');

    expect(git(scope.path, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('feat/login');
    expect(git(made.cwd, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(made.branch);
    expect(git(made.cwd, 'rev-parse', 'HEAD')).toBe(git(scope.path, 'rev-parse', 'origin/main'));
  });
});
