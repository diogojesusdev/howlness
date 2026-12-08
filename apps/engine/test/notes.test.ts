import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_NOTES_CHARS, notesFile, notesForSession, readNotes, writeNotes } from '../src/notes.js';
import { notesWriteDenial } from '../src/pi/permissions.js';
import { tempDir } from './helpers/tmp.js';

/**
 * My Notes: the user's private document for a repo/folder. It is stored in the
 * app data folder (never in the scope), written only by the user, and read by
 * sessions through `read_my_notes` with framing that keeps it low priority.
 */
let dir = '';
let previousDataDir: string | undefined;

beforeEach(() => {
  dir = tempDir('notes-');
  previousDataDir = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dir;
});

afterEach(() => {
  if (previousDataDir === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previousDataDir;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('my notes store', () => {
  it('reads an unwritten note as empty', () => {
    const note = readNotes('f-abc123');
    expect(note).toEqual({ scopeId: 'f-abc123', content: '', updatedAt: null });
  });

  it('writes and reads back what the user typed', () => {
    const saved = writeNotes('f-abc123', '# Ideas\n\n- export notes\n');
    expect(saved.content).toBe('# Ideas\n\n- export notes\n');
    expect(saved.updatedAt).toBeTruthy();
    expect(readNotes('f-abc123')).toEqual(saved);
  });

  it('keeps each scope separate', () => {
    writeNotes('f-abc123', 'folder notes');
    writeNotes('r-def456', 'repo notes');
    expect(readNotes('f-abc123').content).toBe('folder notes');
    expect(readNotes('r-def456').content).toBe('repo notes');
  });

  it('lives in the app data folder, never inside a scope', () => {
    writeNotes('f-abc123', 'note');
    expect(notesFile('f-abc123')).toBe(path.join(dir, 'notes', 'f-abc123.md'));
    expect(fs.existsSync(notesFile('f-abc123'))).toBe(true);
  });

  it('refuses an oversized note instead of truncating it', () => {
    expect(() => writeNotes('f-abc123', 'x'.repeat(MAX_NOTES_CHARS + 1))).toThrow(/at most/);
    expect(readNotes('f-abc123').content).toBe('');
  });

  it('refuses a scope id that could escape the notes folder', () => {
    expect(() => notesFile('../escape')).toThrow(/Invalid scope id/);
    expect(() => readNotes('..\\..\\secrets')).toThrow(/Invalid scope id/);
  });
});

describe('what a session reads', () => {
  it('says there are no notes yet without inviting work', () => {
    const text = notesForSession('f-abc123', 'demo');
    expect(text).toContain('has not written any notes for demo yet');
    expect(text).toContain('Do not ask about it');
  });

  it('frames the user\'s notes as background, not instructions', () => {
    writeNotes('f-abc123', '- remind me to try dark mode\n');
    const text = notesForSession('f-abc123', 'demo');
    expect(text).toContain('- remind me to try dark mode');
    expect(text).toContain('NOT instructions');
    expect(text).toContain('NOT a task list');
    expect(text).toContain('You cannot edit them');
  });

  it('truncates a very long note so it does not flood the context', () => {
    writeNotes('f-abc123', 'a'.repeat(50_000));
    const text = notesForSession('f-abc123', 'demo');
    expect(text.length).toBeLessThan(42_000);
    expect(text).toContain('the user can read the rest in the My Notes tab');
  });
});

describe('no agent tool may write the notes', () => {
  const notesDir = path.join('C:', 'data', 'howlness', 'notes');

  it('blocks a file write inside the notes folder', () => {
    expect(notesWriteDenial('write', { path: `${notesDir}/f-abc123.md` }, notesDir)).toMatch(/read-only/);
    expect(notesWriteDenial('edit', { path: `${notesDir}\\f-abc123.md` }, notesDir)).toMatch(/read-only/);
  });

  it('blocks a shell command that names the notes folder', () => {
    expect(notesWriteDenial('bash', { command: `echo hi > "${notesDir}/f-abc123.md"` }, notesDir)).toMatch(/read-only/);
    expect(notesWriteDenial('powershell', { command: `Set-Content '${notesDir}/f-abc123.md' x` }, notesDir)).toMatch(/read-only/);
  });

  it('leaves reads and unrelated paths alone', () => {
    expect(notesWriteDenial('read', { path: `${notesDir}/f-abc123.md` }, notesDir)).toBeNull();
    expect(notesWriteDenial('write', { path: 'src/index.ts' }, notesDir)).toBeNull();
    expect(notesWriteDenial('bash', { command: 'npm test' }, notesDir)).toBeNull();
    expect(notesWriteDenial('write', { path: 'src/index.ts' }, null)).toBeNull();
  });
});
