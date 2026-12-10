import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SessionArtifact } from '@howlness/protocol';
import {
  MAX_ARTIFACTS,
  artifactFile,
  artifactFilename,
  artifactKind,
  artifactRelPath,
  describePublished,
  etagOf,
  publishArtifact,
  readArtifactFile,
  sanitizeArtifacts,
  sortArtifacts,
  writeArtifactFile,
  type PublishResult,
} from '../src/artifacts.js';

const stored = (title: string, extra: Record<string, unknown> = {}) => ({ title, source: 'stored' as const, path: 'a.md', ...extra });

function must(result: PublishResult) {
  if (!result.ok) throw new Error(result.error);
  return result;
}

describe('artifact kinds and file names', () => {
  it('renders markdown and shows everything else as text', () => {
    expect(artifactKind('docs/PLAN.md')).toBe('markdown');
    expect(artifactKind('notes.MARKDOWN')).toBe('markdown');
    expect(artifactKind('data.json')).toBe('text');
    expect(artifactKind('Makefile')).toBe('text');
  });

  it('builds a safe file name from the title when none is given', () => {
    expect(artifactFilename('Migration plan: v2 / final')).toBe('migration-plan-v2-final.md');
    expect(artifactFilename('   ')).toBe('artifact.md');
  });

  it('keeps only a name, never a path, and drops characters Windows refuses', () => {
    expect(artifactFilename('x', '../../etc/passwd')).toBe('passwd.md');
    expect(artifactFilename('x', 'C:\\Users\\me\\report.md')).toBe('report.md');
    expect(artifactFilename('x', 'what?<is>*this.md')).toBe('whatisthis.md');
    expect(artifactFilename('x', '..hidden.md')).toBe('hidden.md');
  });

  it('turns an extension the reader cannot show into .txt, and adds .md when there is none', () => {
    expect(artifactFilename('x', 'run.exe')).toBe('run.txt');
    expect(artifactFilename('x', 'notes')).toBe('notes.md');
    expect(artifactFilename('x', 'report.json')).toBe('report.json');
  });

  it('refuses reserved device names and caps the length', () => {
    expect(artifactFilename('x', 'con.md')).toBe('_con.md');
    const long = artifactFilename('x', `${'a'.repeat(300)}.md`);
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith('.md')).toBe(true);
  });

  it('normalises a referenced path', () => {
    expect(artifactRelPath('.\\docs\\\\plan.md')).toBe('docs/plan.md');
    expect(artifactRelPath('./a.md')).toBe('a.md');
  });
});

describe('publishing an artifact', () => {
  it('adds one, with a title clipped to a line and a first revision', () => {
    const { artifact, created, artifacts } = must(publishArtifact([], stored('  A   long\ntitle ', { summary: ' what it is ' })));
    expect(created).toBe(true);
    expect(artifacts).toHaveLength(1);
    expect(artifact).toMatchObject({ title: 'A long title', summary: 'what it is', kind: 'markdown', source: 'stored', revision: 1 });
    expect(artifact.id).toMatch(/^art_/);
    expect(artifact.updatedAt).toBe(artifact.createdAt);
  });

  it('needs a title', () => {
    expect(publishArtifact([], stored('   '))).toEqual({ ok: false, error: 'An artifact needs a title.' });
  });

  it('updates in place by id: keeps id, creation time and file, counts a revision', () => {
    const first = must(publishArtifact([], stored('Plan', { path: 'plan.md' }))).artifact;
    const next = must(publishArtifact([first], stored('Plan v2', { id: first.id, path: 'other.md', summary: 'now longer' })));
    expect(next.created).toBe(false);
    expect(next.artifacts).toHaveLength(1);
    expect(next.artifact).toMatchObject({ id: first.id, title: 'Plan v2', summary: 'now longer', path: 'plan.md', revision: 2, createdAt: first.createdAt });
  });

  it('treats the same title as the same artifact, whatever its case', () => {
    const first = must(publishArtifact([], stored('Release notes'))).artifact;
    const next = must(publishArtifact([first], stored('release NOTES')));
    expect(next.created).toBe(false);
    expect(next.artifacts).toHaveLength(1);
    expect(next.artifact.revision).toBe(2);
  });

  it('treats the same file as the same artifact, and lets a file be pointed elsewhere', () => {
    const first = must(publishArtifact([], { title: 'Spec', source: 'file', path: 'docs/spec.md' })).artifact;
    const again = must(publishArtifact([first], { title: 'The spec', source: 'file', path: 'docs/spec.md' }));
    expect(again.created).toBe(false);
    expect(again.artifact.id).toBe(first.id);
    const moved = must(publishArtifact(again.artifacts, { id: first.id, title: 'The spec', source: 'file', path: 'docs/spec.txt' }));
    expect(moved.artifact).toMatchObject({ path: 'docs/spec.txt', kind: 'text' });
  });

  it('keeps the summary when an update does not give one, and clears it when given empty', () => {
    const first = must(publishArtifact([], stored('A', { summary: 'kept' }))).artifact;
    expect(must(publishArtifact([first], stored('A'))).artifact.summary).toBe('kept');
    expect(must(publishArtifact([first], stored('A', { summary: '' }))).artifact.summary).toBeNull();
  });

  it('stops at the ceiling for new artifacts but still lets old ones update', () => {
    let list: SessionArtifact[] = [];
    for (let index = 0; index < MAX_ARTIFACTS; index += 1) list = must(publishArtifact(list, stored(`Doc ${index}`))).artifacts;
    const refused = publishArtifact(list, stored('One too many'));
    expect(refused.ok).toBe(false);
    expect(must(publishArtifact(list, stored('Doc 3'))).artifacts).toHaveLength(MAX_ARTIFACTS);
  });
});

describe('the stored list', () => {
  it('shows the newest update first', () => {
    const a = { ...must(publishArtifact([], stored('A'))).artifact, updatedAt: '2026-01-01T00:00:00.000Z' };
    const b = { ...must(publishArtifact([], stored('B'))).artifact, updatedAt: '2026-02-01T00:00:00.000Z' };
    expect(sortArtifacts([a, b]).map((item) => item.title)).toEqual(['B', 'A']);
  });

  it('is read back without bad entries, duplicates or anything that is not a list', () => {
    expect(sanitizeArtifacts(undefined)).toEqual([]);
    expect(sanitizeArtifacts('nope')).toEqual([]);
    const good = must(publishArtifact([], stored('Good'))).artifact;
    const read = sanitizeArtifacts([good, good, null, 4, { id: 'x' }, { ...good, id: 'y', source: 'cloud' }, { ...good, id: 'z', title: '  ' }]);
    expect(read).toEqual([good]);
  });

  it('recomputes the kind from the path and repairs a missing revision', () => {
    const read = sanitizeArtifacts([{ id: 'a', title: 'T', source: 'file', path: 'x.json', kind: 'markdown', revision: 0, createdAt: '2026-01-01T00:00:00.000Z' }]);
    expect(read[0]).toMatchObject({ kind: 'text', revision: 1, updatedAt: '2026-01-01T00:00:00.000Z' });
  });
});

describe('what the agent is told', () => {
  it('names the id to update it with and says where the user sees it', () => {
    const { artifact } = must(publishArtifact([], stored('Plan')));
    const created = describePublished(artifact, true, 1);
    expect(created).toContain(artifact.id);
    expect(created).toContain('Artifacts tab');
    expect(describePublished({ ...artifact, revision: 3 }, false, 2)).toContain('Updated (revision 3)');
  });
});

describe('reading an artifact file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-artifact-'));

  it('returns the text', () => {
    const file = path.join(dir, 'a.md');
    fs.writeFileSync(file, '# Hello\n');
    expect(readArtifactFile(file)).toEqual({ content: '# Hello\n', truncated: false, binary: false, missing: false, etag: etagOf('# Hello\n') });
  });

  it('reports a missing file, a folder and a binary file instead of throwing', () => {
    expect(readArtifactFile(path.join(dir, 'gone.md')).missing).toBe(true);
    expect(readArtifactFile(dir).missing).toBe(true);
    const bin = path.join(dir, 'b.bin');
    fs.writeFileSync(bin, Buffer.from([1, 2, 0, 3]));
    expect(readArtifactFile(bin)).toMatchObject({ binary: true, missing: false, content: '' });
  });

  it('cuts a very large file and says so', () => {
    const big = path.join(dir, 'big.txt');
    fs.writeFileSync(big, 'x'.repeat(700_000));
    const read = readArtifactFile(big);
    expect(read.truncated).toBe(true);
    expect(read.content.length).toBe(600_000);
  });
});

describe('where an artifact file is, for reading and saving', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-artifact-where-'));
  const roots = { store: path.join(root, 'store', 's1'), cwd: path.join(root, 'repo') };

  it('keeps a stored artifact in its own folder of the store, and a file inside the working folder', () => {
    expect(artifactFile({ id: 'art_1', source: 'stored', path: 'plan.md' }, roots)).toBe(path.join(roots.store, 'art_1', 'plan.md'));
    expect(artifactFile({ id: 'art_2', source: 'file', path: 'docs/REPORT.md' }, roots)).toBe(path.join(roots.cwd, 'docs', 'REPORT.md'));
  });

  it('refuses a record whose path leaves its folder', () => {
    expect(() => artifactFile({ id: 'art_1', source: 'file', path: '../outside.txt' }, roots)).toThrow(/outside/);
    expect(() => artifactFile({ id: 'art_1', source: 'file', path: 'docs/../../outside.txt' }, roots)).toThrow(/outside/);
    expect(() => artifactFile({ id: 'art_1', source: 'stored', path: '../art_2/plan.md' }, roots)).toThrow(/outside/);
    expect(() => artifactFile({ id: 'art_1', source: 'file', path: path.join(root, 'elsewhere.md') }, roots)).toThrow(/outside/);
    expect(() => artifactFile({ id: 'art_1', source: 'file', path: '.' }, roots)).toThrow(/no file/);
  });
});

describe('saving an edit of an artifact file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-artifact-write-'));
  const status = (fn: () => unknown): number | undefined => {
    try {
      fn();
    } catch (error) {
      return (error as { status?: number }).status;
    }
    return undefined;
  };

  it('writes when the file is still the version the editor opened, and returns the new etag', () => {
    const file = path.join(dir, 'a.md');
    fs.writeFileSync(file, 'one\n');
    const { etag } = readArtifactFile(file);
    const saved = writeArtifactFile(file, { content: 'two\n', etag });
    expect(fs.readFileSync(file, 'utf8')).toBe('two\n');
    expect(saved.etag).toBe(readArtifactFile(file).etag);
    expect(saved.etag).not.toBe(etag);
  });

  it('refuses with a 409 when the agent wrote the file since, and writes nothing', () => {
    const file = path.join(dir, 'b.md');
    fs.writeFileSync(file, 'opened\n');
    const { etag } = readArtifactFile(file);
    fs.writeFileSync(file, 'the agent wrote this\n');
    expect(status(() => writeArtifactFile(file, { content: 'mine\n', etag }))).toBe(409);
    expect(fs.readFileSync(file, 'utf8')).toBe('the agent wrote this\n');
    expect(status(() => writeArtifactFile(file, { content: 'mine\n' }))).toBe(409);
  });

  it('overwrites a changed file when forced', () => {
    const file = path.join(dir, 'c.md');
    fs.writeFileSync(file, 'theirs\n');
    writeArtifactFile(file, { content: 'mine\n', etag: 'stale', force: true });
    expect(fs.readFileSync(file, 'utf8')).toBe('mine\n');
  });

  it('keeps CRLF line endings of a file that had them', () => {
    const file = path.join(dir, 'd.txt');
    fs.writeFileSync(file, 'a\r\nb\r\n');
    writeArtifactFile(file, { content: 'a\nb\nc\n', etag: readArtifactFile(file).etag });
    expect(fs.readFileSync(file, 'utf8')).toBe('a\r\nb\r\nc\r\n');
  });

  it('refuses binary and cut-off files, a gone file and content that is not text', () => {
    const bin = path.join(dir, 'e.bin');
    fs.writeFileSync(bin, Buffer.from([1, 0, 2]));
    expect(status(() => writeArtifactFile(bin, { content: 'x', etag: '' }))).toBe(400);
    const big = path.join(dir, 'f.txt');
    fs.writeFileSync(big, 'x'.repeat(700_000));
    expect(status(() => writeArtifactFile(big, { content: 'x', etag: readArtifactFile(big).etag }))).toBe(400);
    expect(status(() => writeArtifactFile(path.join(dir, 'gone.md'), { content: 'x', etag: '' }))).toBe(409);
    expect(status(() => writeArtifactFile(path.join(dir, 'a.md'), { content: 42 }))).toBe(400);
  });
});
