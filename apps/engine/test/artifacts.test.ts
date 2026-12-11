import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { artifactFile, artifactKind, sanitizeArtifacts, type SessionArtifact } from '../src/artifacts.js';

// The session-level artifacts PI sessions kept before the repo collection; only read back to migrate them.
describe('the legacy session list', () => {
  const good: SessionArtifact = {
    id: 'art_1', title: 'Good', summary: null, kind: 'markdown', source: 'stored', path: 'a.md',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', revision: 1,
  };

  it('renders markdown and shows everything else as text', () => {
    expect(artifactKind('docs/PLAN.md')).toBe('markdown');
    expect(artifactKind('data.json')).toBe('text');
  });

  it('is read back without bad entries, duplicates or anything that is not a list', () => {
    expect(sanitizeArtifacts(undefined)).toEqual([]);
    expect(sanitizeArtifacts('nope')).toEqual([]);
    const read = sanitizeArtifacts([good, good, null, 4, { id: 'x' }, { ...good, id: 'y', source: 'cloud' }, { ...good, id: 'z', title: '  ' }]);
    expect(read).toEqual([good]);
  });

  it('recomputes the kind from the path and repairs a missing revision', () => {
    const read = sanitizeArtifacts([{ id: 'a', title: 'T', source: 'file', path: 'x.json', kind: 'markdown', revision: 0, createdAt: '2026-01-01T00:00:00.000Z' }]);
    expect(read[0]).toMatchObject({ kind: 'text', revision: 1, updatedAt: '2026-01-01T00:00:00.000Z' });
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
