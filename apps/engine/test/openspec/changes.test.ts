import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  changeDetail,
  changeIdFrom,
  cleanArtifactPath,
  etagOf,
  findChange,
  globToRegExp,
  listChanges,
  listSpecs,
  readArtifact,
  readDelta,
  readSpec,
  resolveArtifact,
  tickTask,
  titleOf,
  writeArtifact,
} from '../../src/features/openspec/changes.js';
import { readSchema } from '../../src/features/openspec/schema.js';
import { copyFixture, FIXTURES } from './fixtures.js';

const STORE = path.join(FIXTURES, 'tdd-store');
const DEFAULT = path.join(FIXTURES, 'default-schema');
const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const status = async (promise: Promise<unknown>): Promise<number | undefined> => {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { status?: number }).status;
  }
};

describe('findChange', () => {
  it('resolves an active change by its id, and an archived one by its plain name or dated folder id', () => {
    expect(findChange(STORE, 'harden-auth')).toMatchObject({ id: 'harden-auth', name: 'harden-auth', archived: false });
    expect(findChange(STORE, 'add-profile-photo')).toMatchObject({ id: '2026-11-30-add-profile-photo', name: 'add-profile-photo', archived: true });
    expect(findChange(STORE, '2026-11-30-add-profile-photo')).toMatchObject({ id: '2026-11-30-add-profile-photo', name: 'add-profile-photo', archived: true });
  });

  it('has no change for an unknown name, a path or nothing', () => {
    expect(findChange(STORE, 'no-such-change')).toBeNull();
    expect(findChange(STORE, 'archive/2026-11-30-add-profile-photo')).toBeNull();
    expect(findChange(STORE, 'archive')).toBeNull();
    expect(findChange(STORE, null)).toBeNull();
  });
});

describe('cleanArtifactPath', () => {
  it('keeps paths inside openspec/ with forward slashes', () => {
    expect(cleanArtifactPath('openspec\\changes\\x\\tasks.md')).toBe('openspec/changes/x/tasks.md');
  });

  it('refuses traversal, absolute paths, drives, .git and anything outside openspec/', () => {
    for (const bad of ['openspec/../README.md', '../openspec/x.md', '/etc/passwd', 'C:/Windows/win.ini', 'openspec/.git/config',
      'README.md', 'openspec', 'openspec//x.md', 'openspec/./x.md', '', null, 'openspec/a\u0000.md']) {
      expect(() => cleanArtifactPath(bad), String(bad)).toThrow(/inside openspec/);
    }
  });

  it('refuses to read through a symlink out of the root', async () => {
    const dir = copyFixture('tdd-store');
    temps.push(dir);
    const outside = copyFixture('not-openspec');
    temps.push(outside);
    try {
      fs.symlinkSync(outside, path.join(dir, 'openspec', 'linked'), 'junction');
    } catch {
      return; // no permission to create links on this machine
    }
    await expect(resolveArtifact(dir, 'openspec/linked/README.md')).rejects.toThrow(/link/);
  });
});

describe('globToRegExp', () => {
  it('matches schema generates patterns', () => {
    expect(globToRegExp('specs/**/*.md').test('specs/auth/spec.md')).toBe(true);
    expect(globToRegExp('specs/**/*.md').test('specs/a/b/spec.md')).toBe(true);
    expect(globToRegExp('specs/**/*.md').test('specs/spec.md')).toBe(true);
    expect(globToRegExp('specs/**/*.md').test('design.md')).toBe(false);
    expect(globToRegExp('tasks.md').test('tasks.md')).toBe(true);
    expect(globToRegExp('tasks.md').test('tasksXmd')).toBe(false);
  });
});

describe('titleOf', () => {
  it('uses the first heading of proposal.md without the change-id prefix', () => {
    expect(titleOf('# harden-auth: Harden authentication\n', 'harden-auth')).toBe('Harden authentication');
    expect(titleOf('# Add search filters\n', 'add-search-filters')).toBe('Add search filters');
    expect(titleOf('## Why\nno title', 'x')).toBe('x');
    expect(titleOf(null, 'x')).toBe('x');
  });
});

describe('listChanges', () => {
  it('lists the store: two active changes and one archived', async () => {
    const { changes, archived } = await listChanges(STORE, readSchema(STORE));
    expect(changes.map((change) => change.id).sort()).toEqual(['add-dark-mode', 'harden-auth']);
    const harden = changes.find((change) => change.id === 'harden-auth')!;
    expect(harden).toMatchObject({ step: 'Apply', label: 'Applying', tasks: { done: 3, total: 7 }, title: 'Harden authentication', archived: false, path: 'openspec/changes/harden-auth' });
    expect(harden.review).toEqual({ verdict: 'APPROVE_WITH_CHANGES', changesApplied: 'yes', passed: true });
    const dark = changes.find((change) => change.id === 'add-dark-mode')!;
    expect(dark).toMatchObject({ step: 'Propose', label: 'Design', tasks: null, review: null });
    expect(archived).toHaveLength(1);
    expect(archived[0]).toMatchObject({ id: '2026-11-30-add-profile-photo', name: 'add-profile-photo', archivedOn: '2026-11-30', step: 'Archive', label: 'Archived', archived: true });
  });

  it('lists a default-schema project', async () => {
    const { changes, archived } = await listChanges(DEFAULT, readSchema(DEFAULT));
    expect(archived).toEqual([]);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ id: 'add-search-filters', step: 'Apply', label: 'Applying', tasks: { done: 1, total: 2 } });
  });
});

describe('changeDetail', () => {
  it('gives artifacts in schema order, documents, tasks and the delta with all four kinds', async () => {
    const detail = await changeDetail(STORE, readSchema(STORE), 'harden-auth');
    expect(detail.artifacts.map((artifact) => [artifact.id, artifact.present])).toEqual([
      ['clarify', true], ['proposal', true], ['specs', true], ['design', true], ['review', true], ['test-plan', true], ['tasks', true], ['verify', false],
    ]);
    expect(detail.artifacts.find((artifact) => artifact.id === 'tasks')).toMatchObject({ done: 3, total: 7 });
    expect(detail.artifacts.find((artifact) => artifact.id === 'specs')!.paths).toEqual(['openspec/changes/harden-auth/specs/auth/spec.md']);
    expect(detail.documents.map((doc) => doc.name)).toEqual(['clarify.md', 'proposal.md', 'specs/auth/spec.md', 'design.md', 'review.md', 'test-plan.md', 'tasks.md']);
    const proposal = detail.documents.find((doc) => doc.name === 'proposal.md')!;
    expect(proposal.etag).toBe(etagOf(proposal.text));
    expect(proposal.editable).toBe(true);
    expect(detail.taskList).toMatchObject({ path: 'openspec/changes/harden-auth/tasks.md', done: 3, total: 7 });
    expect(detail.taskList!.items.find((item) => item.text.startsWith('1.2.1'))!.depth).toBe(1);
    expect(detail.deltas).toEqual([{ path: 'openspec/changes/harden-auth/specs/auth/spec.md', capability: 'auth', hasMain: true, counts: { added: 1, modified: 1, removed: 1, renamed: 1 } }]);
  });

  it('opens an archived change, by its dated folder id or by its name, and a delta of a new capability', async () => {
    const archived = await changeDetail(STORE, readSchema(STORE), '2026-11-30-add-profile-photo');
    expect(archived).toMatchObject({ id: '2026-11-30-add-profile-photo', name: 'add-profile-photo', archived: true, taskList: { done: 2, total: 2 } });
    // Sessions and routes carry the change name without its archive date.
    expect(await changeDetail(STORE, readSchema(STORE), 'add-profile-photo')).toMatchObject({ id: '2026-11-30-add-profile-photo', name: 'add-profile-photo', archived: true, taskList: { done: 2, total: 2 } });
    const dark = await changeDetail(STORE, readSchema(STORE), 'add-dark-mode');
    expect(dark.deltas).toEqual([{ path: 'openspec/changes/add-dark-mode/specs/ui/spec.md', capability: 'ui', hasMain: false, counts: { added: 1, modified: 0, removed: 0, renamed: 0 } }]);
  });

  it('404s on unknown or unsafe change ids', async () => {
    const schema = readSchema(STORE);
    expect(await status(changeDetail(STORE, schema, 'nope'))).toBe(404);
    expect(await status(changeDetail(STORE, schema, '..'))).toBe(404);
    expect(await status(changeDetail(STORE, schema, 'archive'))).toBe(404);
    expect(await status(changeDetail(STORE, schema, '../../specs'))).toBe(404);
  });
});

describe('readDelta', () => {
  it('pairs a delta spec with its main spec', async () => {
    const delta = await readDelta(STORE, 'harden-auth', 'openspec/changes/harden-auth/specs/auth/spec.md');
    expect(delta).toMatchObject({ capability: 'auth', mainPath: 'openspec/specs/auth/spec.md', hasMain: true, parsed: true, unchanged: 0 });
    expect(delta.changes.map((change) => change.kind)).toEqual(['renamed', 'removed', 'modified', 'added']);
  });

  it('refuses a file that is not a delta spec of that change', async () => {
    await expect(readDelta(STORE, 'harden-auth', 'openspec/changes/harden-auth/proposal.md')).rejects.toThrow(/not a delta spec/);
    await expect(readDelta(STORE, 'harden-auth', 'openspec/changes/add-dark-mode/specs/ui/spec.md')).rejects.toThrow(/not a delta spec/);
    expect(await status(readDelta(STORE, 'harden-auth', '../secrets.md'))).toBe(400);
  });
});

describe('specs', () => {
  it('lists capabilities with requirement counts and reads one', async () => {
    expect(await listSpecs(STORE)).toEqual([
      { id: 'auth', path: 'openspec/specs/auth/spec.md', requirements: 3 },
      { id: 'profile', path: 'openspec/specs/profile/spec.md', requirements: 2 },
    ]);
    const auth = await readSpec(STORE, 'auth');
    expect(auth.items.map((item) => item.name)).toEqual(['Login', 'Logout', 'Session timeout']);
    expect(await status(readSpec(STORE, '..'))).toBe(400);
    expect(await status(readSpec(STORE, 'missing'))).toBe(404);
  });
});

describe('writeArtifact', () => {
  it('saves with the right etag and keeps CRLF line endings', async () => {
    const dir = copyFixture('tdd-store');
    temps.push(dir);
    const rel = 'openspec/changes/harden-auth/design.md';
    fs.writeFileSync(path.join(dir, rel), '# Design\r\nold\r\n');
    const before = await readArtifact(dir, rel);
    const saved = await writeArtifact(dir, rel, { text: '# Design\nnew\n', etag: before.etag });
    expect(fs.readFileSync(path.join(dir, rel), 'utf8')).toBe('# Design\r\nnew\r\n');
    expect(saved).toEqual({ path: rel, etag: etagOf('# Design\r\nnew\r\n') });
  });

  it('refuses a stale etag with 409 and writes nothing', async () => {
    const dir = copyFixture('tdd-store');
    temps.push(dir);
    const rel = 'openspec/changes/harden-auth/proposal.md';
    const original = fs.readFileSync(path.join(dir, rel), 'utf8');
    const error = await writeArtifact(dir, rel, { text: 'mine', etag: etagOf('something older') }).catch((err: unknown) => err as { status: number; etag: string; message: string });
    expect(error).toMatchObject({ status: 409, etag: etagOf(original) });
    expect(error!.message).toMatch(/changed on disk/);
    expect(fs.readFileSync(path.join(dir, rel), 'utf8')).toBe(original);
    await writeArtifact(dir, rel, { text: 'forced', etag: 'stale', force: true });
    expect(fs.readFileSync(path.join(dir, rel), 'utf8')).toBe('forced');
  });

  it('refuses traversal, new files and non-editable files', async () => {
    const dir = copyFixture('tdd-store');
    temps.push(dir);
    expect(await status(writeArtifact(dir, 'openspec/../README.md', { text: 'x', etag: '' }))).toBe(400);
    expect(await status(writeArtifact(dir, 'README.md', { text: 'x', etag: '' }))).toBe(400);
    expect(await status(writeArtifact(dir, 'openspec/changes/harden-auth/new.md', { text: 'x', etag: '' }))).toBe(404);
    fs.writeFileSync(path.join(dir, 'openspec/notes.txt'), 'plain');
    await expect(writeArtifact(dir, 'openspec/notes.txt', { text: 'x', etag: etagOf('plain') })).rejects.toThrow(/cannot be edited/);
    expect(fs.readFileSync(path.join(dir, 'README.md'), 'utf8')).not.toBe('x');
  });
});

describe('tickTask', () => {
  it('ticks and unticks one line, guarded by the etag, keeping line endings', async () => {
    const root = copyFixture('tdd-store');
    temps.push(root);
    const schema = readSchema(root);
    const file = path.join(root, 'openspec/changes/harden-auth/tasks.md');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n'));
    const read = await readArtifact(root, 'openspec/changes/harden-auth/tasks.md');
    const line = read.text.split(/\r?\n/).findIndex((text) => text.includes('1.3 Send the reset email')) + 1;
    const ticked = await tickTask(root, schema, 'harden-auth', line, { done: true, etag: read.etag });
    expect(ticked.taskList).toMatchObject({ done: 4, total: 7 });
    expect(ticked.taskList.items.find((item) => item.line === line)).toMatchObject({ done: true, text: '1.3 Send the reset email' });
    const text = fs.readFileSync(file, 'utf8');
    expect(text).toContain('- [x] 1.3 Send the reset email\r\n');
    expect(text).not.toMatch(/[^\r]\n/);
    expect(ticked.etag).toBe(etagOf(text));
    // The old etag is stale now.
    expect(await status(tickTask(root, schema, 'harden-auth', line, { done: false, etag: read.etag }))).toBe(409);
    const back = await tickTask(root, schema, 'harden-auth', line, { done: false, etag: ticked.etag });
    expect(back.taskList.done).toBe(3);
    // Not a task line, a bad line, a missing value, an archived change.
    expect(await status(tickTask(root, schema, 'harden-auth', 1, { done: true, etag: back.etag }))).toBe(400);
    expect(await status(tickTask(root, schema, 'harden-auth', 0, { done: true, etag: back.etag }))).toBe(400);
    expect(await status(tickTask(root, schema, 'harden-auth', line, { etag: back.etag }))).toBe(400);
    expect(await status(tickTask(root, schema, '2026-11-30-add-profile-photo', 1, { done: true, etag: '' }))).toBe(400);
    expect(await status(tickTask(root, schema, 'add-dark-mode', 1, { done: true, etag: '' }))).toBe(404);
  });
});

describe('changeIdFrom', () => {
  it('makes a short kebab id from a description', () => {
    expect(changeIdFrom('Add an audit log for admin actions!')).toBe('add-an-audit-log-for-admin-actions');
    expect(changeIdFrom('Café — réservation')).toBe('cafe-reservation');
    expect(changeIdFrom('   ')).toBe('change');
    expect(changeIdFrom('word '.repeat(30)).length).toBeLessThanOrEqual(48);
  });
});
