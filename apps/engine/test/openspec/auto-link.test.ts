import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { repoOfEdit } from '../../src/features/openspec/auto-link.js';
import { tempDir } from '../helpers/tmp.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function repo(name: string): string {
  const dir = tempDir(`auto-link-${name}-`);
  fs.mkdirSync(path.join(dir, 'src'));
  fs.writeFileSync(path.join(dir, 'src', 'a.ts'), 'export {};\n');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'first');
  return dir;
}

describe('the repo an edited file belongs to', () => {
  const store = repo('store');
  const app = repo('app');
  const scopes = [{ id: 'app', kind: 'repo', host: 'github.com', repo: 'acme/app', path: app, label: 'app' } as Scope];
  const of = (file: string, list = scopes, dataDir = tempDir('auto-link-data-')) => repoOfEdit(file, { cwd: store, store, scopes: list, dataDir });

  it('names a known workspace, also when the edit is in a worktree of it', () => {
    expect(of(path.join(app, 'src/a.ts'))).toEqual({ kind: 'repo', host: 'github.com', repo: 'acme/app' });
    const worktree = path.join(tempDir('auto-link-worktree-'), 'w');
    git(app, 'worktree', 'add', '-q', '-b', 'feat/x', worktree);
    expect(of(path.join(worktree, 'src/a.ts'))).toEqual({ kind: 'repo', host: 'github.com', repo: 'acme/app' });
  });

  it.runIf(process.platform === 'win32')('matches the workspace, the specs repo and the app data whatever the casing of a Windows path', () => {
    const upper = (dir: string) => dir.toUpperCase();
    expect(of(path.join(app, 'src/a.ts'), [{ ...scopes[0]!, path: upper(app) }])).toEqual({ kind: 'repo', host: 'github.com', repo: 'acme/app' });
    expect(repoOfEdit(path.join(store, 'src/a.ts'), { cwd: app, store: upper(store), scopes: [], dataDir: tempDir('auto-link-data-') })).toBeNull();
    expect(of(path.join(app, 'src/a.ts'), [], upper(path.dirname(app)))).toBeNull();
  });

  it('is nothing for the specs repo, a folder without git and a throwaway checkout', () => {
    expect(of('src/a.ts')).toBeNull();
    expect(of(path.join(path.parse(app).root, 'no-such-folder', 'x.ts'))).toBeNull();
    expect(of(path.join(app, 'src/a.ts'), [])).toEqual({ kind: 'folder', path: app });
    expect(of(path.join(app, 'src/a.ts'), [], path.dirname(app))).toBeNull();
  });
});
