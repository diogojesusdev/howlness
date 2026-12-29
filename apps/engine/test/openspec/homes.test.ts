import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createChangeFolder } from '../../src/features/openspec/changes.js';
import { OpenSpecDetector } from '../../src/features/openspec/detect.js';
import { ChangeHomes } from '../../src/features/openspec/homes.js';
import { ensureBranchWorktree } from '../../src/features/openspec/repos.js';
import { readSchema } from '../../src/features/openspec/schema.js';
import { tempDir } from '../helpers/tmp.js';
import { copyFixture } from './fixtures.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function repo(dir: string): void {
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'store');
}

describe('a change in its own checkout', () => {
  let root: string;
  let base: string;
  let homes: ChangeHomes;
  let scope: { id: string; path: string };

  beforeEach(() => {
    root = copyFixture('default-schema');
    base = tempDir('openspec-homes-');
    homes = new ChangeHomes((item, slug) => path.join(base, item.id, slug));
    scope = { id: 'store', path: root };
  });

  it('gives two changes a folder and a branch each, and lists both once', async () => {
    repo(root);
    const shared = homes.names(scope, root).active;
    for (const name of ['one', 'two']) await createChangeFolder(await homes.ensure(scope, root, name), name, null);
    const one = homes.rootOf(scope, root, 'one');
    const two = homes.rootOf(scope, root, 'two');
    expect(new Set([root, one, two]).size).toBe(3);
    expect(git(one, 'branch', '--show-current')).toBe('feat/one');
    expect(git(two, 'branch', '--show-current')).toBe('feat/two');
    expect(git(root, 'branch', '--show-current')).toBe('main');
    expect(git(root, 'status', '--porcelain')).toBe('');
    expect(fs.existsSync(path.join(two, 'openspec/changes/one'))).toBe(false);
    const listed = await homes.listChanges(scope, root, readSchema(root));
    expect(listed.changes.map((item) => item.name).sort()).toEqual([...shared, 'one', 'two'].sort());
    expect(listed.changes.find((item) => item.name === 'one')?.folder).toBe(one);
    // A change in its own checkout says which branch it is on; one in the workspace's folder says nothing: that is the folder's branch.
    expect(listed.changes.find((item) => item.name === 'one')?.branch).toBe('feat/one');
    expect(listed.changes.find((item) => item.name === 'two')?.branch).toBe('feat/two');
    expect(listed.changes.find((item) => item.name === shared[0])?.branch).toBeUndefined();
    expect(listed.changes.find((item) => item.name === shared[0])?.folder).toBeUndefined();
  });

  it('shows a change archived in its checkout as archived, and drops the checkout once the workspace has it', async () => {
    repo(root);
    const home = await homes.ensure(scope, root, 'one');
    await createChangeFolder(home, 'one', null);
    fs.mkdirSync(path.join(home, 'openspec/changes/archive'), { recursive: true });
    fs.renameSync(path.join(home, 'openspec/changes/one'), path.join(home, 'openspec/changes/archive/2026-12-29-one'));
    expect(homes.names(scope, root).active).not.toContain('one');
    expect(homes.names(scope, root).archived).toContain('one');
    expect(homes.rootOf(scope, root, '2026-12-29-one')).toBe(home);
    // An open copy left behind in the workspace's folder does not come back beside it.
    fs.mkdirSync(path.join(root, 'openspec/changes/one'), { recursive: true });
    expect((await homes.listChanges(scope, root, readSchema(root))).changes.map((item) => item.name)).not.toContain('one');
  });

  it('follows a change renamed inside its checkout', async () => {
    repo(root);
    const home = await homes.ensure(scope, root, 'one');
    await createChangeFolder(home, 'one', null);
    fs.renameSync(path.join(home, 'openspec/changes/one'), path.join(home, 'openspec/changes/better'));
    expect(homes.names(scope, root).active).toContain('better');
    expect(homes.rootOf(scope, root, 'better')).toBe(home);
  });

  it('stays in the workspace folder without git, or when openspec/ was never committed', async () => {
    expect(await homes.ensure(scope, root, 'one')).toBe(root);
    git(root, 'init', '-q', '-b', 'main');
    expect(await homes.ensure(scope, root, 'one')).toBe(root);
    expect(homes.list(scope)).toEqual([]);
  });

  it('works in a workspace that is a subfolder of its repo, and copies the local repo list', async () => {
    const top = tempDir('openspec-mono-');
    fs.cpSync(root, path.join(top, 'specs'), { recursive: true });
    repo(top);
    const inside = { id: 'mono', path: path.join(top, 'specs') };
    fs.writeFileSync(path.join(inside.path, 'REPOS.local.md'), '- acme/api\n');
    const home = await homes.ensure(inside, inside.path, 'one');
    expect(home).toBe(path.join(base, 'mono', 'specs-openspec-one', 'specs'));
    expect(fs.readFileSync(path.join(home, 'REPOS.local.md'), 'utf8')).toBe('- acme/api\n');
  });

  it('names the checkout after the repo, so its editor window has its own title', async () => {
    repo(root);
    const named = { ...scope, repo: 'acme/specs-store' };
    const home = await homes.ensure(named, root, 'one');
    expect(home).toBe(path.join(base, 'store', 'specs-store-openspec-one'));
    await createChangeFolder(home, 'one', null);
    expect(homes.rootOf(named, root, 'one')).toBe(home);
  });

  it('keeps finding, reusing and discarding a checkout made under the old openspec-<change> name', async () => {
    repo(root);
    const legacy = path.join(base, 'store', 'openspec-one');
    await ensureBranchWorktree(root, legacy, 'feat/one');
    await createChangeFolder(legacy, 'one', null);
    const fresh = path.join(base, 'store', `${path.basename(root)}-openspec-one`);
    expect(homes.list(scope)).toEqual([expect.objectContaining({ change: 'one', root: legacy })]);
    expect(homes.rootOf(scope, root, 'one')).toBe(legacy);
    // Ensuring the change again reuses it instead of adding a second checkout.
    expect(await homes.ensure(scope, root, 'one')).toBe(legacy);
    expect(fs.existsSync(fresh)).toBe(false);
    expect(fs.existsSync(legacy)).toBe(true);
    // Both names on disk for one change list it once, from the new one.
    const fresh2 = path.join(base, 'store', `${path.basename(root)}-openspec-one`);
    git(root, 'worktree', 'add', '-q', '-b', 'feat/one-dup', fresh2);
    await createChangeFolder(fresh2, 'one', null);
    expect(homes.list(scope)).toEqual([expect.objectContaining({ change: 'one', root: fresh2 })]);
    expect(homes.rootOf(scope, root, 'one')).toBe(fresh2);
    git(root, 'worktree', 'remove', '--force', fresh2);
    // An empty old checkout is taken back by its old name.
    await ensureBranchWorktree(root, path.join(base, 'store', 'openspec-three'), 'feat/three');
    await homes.discard(scope, 'three');
    expect(fs.existsSync(path.join(base, 'store', 'openspec-three'))).toBe(false);
  });

  it('takes the checkout back when nothing was written, and keeps one that holds work', async () => {
    repo(root);
    const empty = await homes.ensure(scope, root, 'one');
    await homes.discard(scope, 'one');
    expect(fs.existsSync(empty)).toBe(false);
    expect(git(root, 'branch', '--list', 'feat/one')).toBe('');
    const used = await homes.ensure(scope, root, 'two');
    await createChangeFolder(used, 'two', null);
    await homes.discard(scope, 'two');
    expect(fs.existsSync(used)).toBe(true);
  });

  it('reads a change file from its checkout and every other file from the workspace folder', async () => {
    repo(root);
    const home = await homes.ensure(scope, root, 'one');
    await createChangeFolder(home, 'one', null);
    const detector = new OpenSpecDetector({ onChange: () => undefined, homes });
    try {
      expect(detector.fileRoot(scope, 'openspec/changes/one/proposal.md')).toBe(home);
      expect(detector.fileRoot(scope, 'openspec/changes/other/proposal.md')).toBe(root);
      expect(detector.fileRoot(scope, 'openspec/specs/a/spec.md')).toBe(root);
      expect(detector.info(scope)?.activeChanges).toBe(homes.names(scope, root).active.length);
      expect(detector.watching('store\none')).not.toBeNull();
    } finally {
      detector.dispose();
    }
  });
});
