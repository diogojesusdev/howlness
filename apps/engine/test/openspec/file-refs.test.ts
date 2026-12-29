import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileRefExists, MAX_FILE_REF_PATHS, registerFileRefsRoute, resolveFileRefs, type FileRefSources } from '../../src/features/openspec/file-refs.js';
import { ApiServer } from '../../src/server.js';
import { EventHub } from '../../src/ws.js';

let dir = '';
let scope = '';
const write = (file: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'filerefs-'));
  scope = path.join(dir, 'scope');
  fs.mkdirSync(scope);
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const sources = (extra: Partial<FileRefSources> = {}): FileRefSources => ({ scopePath: scope, codeRoots: async () => [], ...extra });

describe('fileRefExists', () => {
  it('finds files of the scope folder, including dot folders and ignored dirs, and misses the rest', async () => {
    write(path.join(scope, 'src/index.ts'));
    write(path.join(scope, '.github/workflows/ci.yml'));
    write(path.join(scope, 'node_modules/pkg/index.js'));
    expect(await fileRefExists('src/index.ts', sources())).toBe(true);
    expect(await fileRefExists('.github/workflows/ci.yml', sources())).toBe(true);
    expect(await fileRefExists('node_modules/pkg/index.js', sources())).toBe(true);
    expect(await fileRefExists('docs/HOSTED-ENGINE.md', sources())).toBe(false);
    expect(await fileRefExists('src', sources())).toBe(false);
    expect(await fileRefExists('', sources())).toBe(false);
  });

  it('matches a shortened path only when exactly one file of the folder ends with it', async () => {
    write(path.join(scope, 'plugins/core/skills/review/SKILL.md'));
    expect(await fileRefExists('review/SKILL.md', sources())).toBe(true);
  });

  it('refuses a shortened path two files of the folder end with', async () => {
    write(path.join(scope, 'plugins/core/skills/review/SKILL.md'));
    write(path.join(scope, 'other/review/SKILL.md'));
    expect(await fileRefExists('review/SKILL.md', sources())).toBe(false);
  });

  it('accepts an explicit outside path when the file is there, sensitive name and all', async () => {
    write(path.join(dir, 'shared/action.yml'));
    write(path.join(dir, '.env.local'));
    expect(await fileRefExists(path.join(dir, 'shared/action.yml'), sources())).toBe(true);
    expect(await fileRefExists('../shared/action.yml', sources())).toBe(true);
    expect(await fileRefExists(path.join(dir, '.env.local'), sources())).toBe(true);
    expect(await fileRefExists('../shared/missing.yml', sources())).toBe(false);
    expect(await fileRefExists('/definitely/not/here/action.yml', sources())).toBe(false);
  });

  it('asks the code repos only when the scope folder, the session and the suffix had nothing', async () => {
    const repo = path.join(dir, 'ui');
    write(path.join(repo, 'src/app.ts'));
    write(path.join(scope, 'src/here.ts'));
    let asked = 0;
    const codeRoots = async () => {
      asked += 1;
      return [{ name: 'ui', scopeId: 's2', dir: repo }];
    };
    expect(await fileRefExists('src/here.ts', sources({ codeRoots }))).toBe(true);
    expect(asked).toBe(0);
    expect(await fileRefExists('ui/src/app.ts', sources({ codeRoots }))).toBe(true);
    expect(asked).toBe(1);
    expect(await fileRefExists('src/missing.ts', sources({ codeRoots }))).toBe(false);
  });

  it('accepts a file the session linked from its own state folder', async () => {
    const linkedExists = (requested: string) => requested === 'files/summary.md';
    expect(await fileRefExists('files/summary.md', sources({ linkedExists }))).toBe(true);
    expect(await fileRefExists('files/other.md', sources({ linkedExists }))).toBe(false);
  });
});

describe('resolveFileRefs', () => {
  it('returns the paths that exist, deduplicated', async () => {
    write(path.join(scope, 'a.ts'));
    expect(await resolveFileRefs(['a.ts', 'missing.ts', 'a.ts', '', '  '], sources())).toEqual(['a.ts']);
  });

  it('caps how many paths one batch checks', async () => {
    const paths: string[] = [];
    for (let index = 0; index < MAX_FILE_REF_PATHS + 5; index += 1) {
      write(path.join(scope, `f${index}.ts`));
      paths.push(`f${index}.ts`);
    }
    const existing = await resolveFileRefs(paths, sources());
    expect(existing).toHaveLength(MAX_FILE_REF_PATHS);
    expect(existing).not.toContain(`f${MAX_FILE_REF_PATHS}.ts`);
  });
});

describe('POST /api/scopes/:id/file-refs', () => {
  it('answers which paths of a batch exist, for the scope, its code repos and the session', async () => {
    const root = path.join(dir, 'workspace');
    fs.mkdirSync(root);
    write(path.join(root, 'docs/a.md'));
    const repo = path.join(dir, 'repo');
    write(path.join(repo, 'src/Main.java'));
    const server = new ApiServer('token', new EventHub());
    registerFileRefsRoute(server, {
      scopes: { get: (id: string) => (id === 'sc1' ? { id: 'sc1', path: root, openspec: { root } } : null) } as never,
      detector: { rootOf: () => root, changeRoot: () => root, fileRoot: (scope: { path: string }) => scope.path } as never,
      repos: { resolve: async () => ({ repos: [] }), pickedRoots: () => [{ name: 'repo', scopeId: null, dir: repo }] } as never,
      hasLinkedFile: (sessionId, wanted) => sessionId === 's1' && wanted === 'files/summary.md',
    });
    const port = await server.listen(0);
    try {
      const post = (id: string, body: unknown) => fetch(`http://127.0.0.1:${port}/api/scopes/${id}/file-refs`, {
        method: 'POST',
        headers: { authorization: 'Bearer token', 'content-type': 'application/json', connection: 'close' },
        body: JSON.stringify(body),
      });
      const answer = await post('sc1', { sessionId: 's1', paths: ['docs/a.md', 'docs/missing.md', 'docs/a.md', 'src/Main.java', 'files/summary.md'] });
      expect(answer.status).toBe(200);
      expect(await answer.json()).toEqual({ existing: ['docs/a.md', 'src/Main.java', 'files/summary.md'] });
      // Without the session, its linked file is not among the workspace's files.
      expect(await (await post('sc1', { paths: ['files/summary.md'] })).json()).toEqual({ existing: [] });
      expect((await post('nope', { paths: ['docs/a.md'] })).status).toBe(404);
    } finally {
      await server.close();
    }
  });
});
