import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ScopeStore } from '../src/scopes.js';
import { tempDir } from './helpers/tmp.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });

let root = '';
let previous: string | undefined;

beforeAll(() => {
  root = tempDir('scope-remote-');
  previous = process.env.HOWLNESS_DATA_DIR;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  if (root) fs.rmSync(root, { recursive: true, force: true });
});

function folder(name: string, remote?: string): string {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  if (remote) git(dir, 'remote', 'add', 'origin', remote);
  return dir;
}

function storeFor(name: string): ScopeStore {
  process.env.HOWLNESS_DATA_DIR = path.join(root, `data-${name}`);
  return new ScopeStore();
}

describe('finding the folder workspace for a repository', () => {
  it('matches a folder scope by its origin URL, for every remote form, ignoring case and .git', async () => {
    const variants: Array<[string, string, string]> = [
      ['https://h.example/acme/widgets.git', 'h.example', 'acme/widgets'],
      ['https://user@H.EXAMPLE/Acme/Widgets', 'H.EXAMPLE', 'ACME/WIDGETS'],
      ['git@h.example:acme/widgets.git', 'h.example', 'acme/widgets'],
      ['ssh://git@h.example:22/acme/widgets.git', 'h.example', 'acme/widgets'],
      ['ssh://git@h.example/acme/widgets', 'h.example', 'acme/widgets'],
    ];
    for (const [index, [url, host, repo]] of variants.entries()) {
      const store = storeFor(`variant-${index}`);
      const added = store.add({ kind: 'folder', path: folder(`variant-${index}`, url) });
      expect(await store.folderForRepo(host, repo), url).toMatchObject({ id: added.id, kind: 'folder' });
      expect(await store.folderForRepo('other.example', 'acme/widgets'), url).toBeNull();
    }
  });

  it('ignores folder scopes with another remote and background or internal folders', async () => {
    const store = storeFor('ignored');
    store.add({ kind: 'folder', path: folder('other', 'https://h.example/acme/other.git') });
    store.add({ kind: 'folder', path: folder('background', 'https://h.example/acme/widgets.git'), background: true });
    const { paths } = await import('../src/paths.js');
    const scratch = paths.scratch();
    fs.mkdirSync(scratch, { recursive: true });
    git(scratch, 'init', '-q', '-b', 'main');
    git(scratch, 'remote', 'add', 'origin', 'https://h.example/acme/widgets.git');
    const internal = store.add({ kind: 'folder', path: scratch });
    expect(internal.internal).toBe(true);
    expect(await store.folderForRepo('h.example', 'acme/widgets')).toBeNull();
  });

  it('finds a folder workspace over a background one and returns null when nothing matches', async () => {
    const store = storeFor('matching');
    const visible = store.add({ kind: 'folder', path: folder('visible', 'https://h.example/acme/widgets.git') });
    store.add({ kind: 'folder', path: folder('hidden', 'https://h.example/acme/widgets.git'), background: true });
    expect((await store.folderForRepo('h.example', 'acme/widgets'))?.id).toBe(visible.id);
    expect(await store.folderForRepo('h.example', 'acme/missing')).toBeNull();
  });
});
