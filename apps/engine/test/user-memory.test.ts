import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UserMemoryLimits } from '@howlness/protocol';
import { MAX_TURN_MEMORY_WRITES } from '../src/memory.js';
import {
  DEFAULT_USER_MEMORY,
  MAX_ALIASES,
  userMemoryBridge,
  userMemoryContext,
  userMemoryInstruction,
  userMemoryLimits,
  UserMemoryStore,
  userMemoryWritesOn,
} from '../src/user-memory.js';
import { taintReason } from '../src/taint.js';
import { resultIsUntrusted } from '../src/untrusted.js';
import { tempDir } from './helpers/tmp.js';

/**
 * What the agents know about the user (user-memory.ts): notes and a glossary in one file shared by every scope.
 * Unlike a folder's memory it never evicts; agents add and rewrite, only the user deletes.
 */
let dir = '';
let count = 0;

beforeAll(() => {
  dir = tempDir('user-memory-');
});

afterAll(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const tempStore = (limits: Partial<UserMemoryLimits> = {}) => {
  count += 1;
  return new UserMemoryStore(path.join(dir, `store-${count}`, 'user-memory.json'), () => ({ ...DEFAULT_USER_MEMORY, ...limits }));
};
const status = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { status?: number }).status;
  }
  return null;
};

describe('limits', () => {
  it('falls back to the defaults and clamps what the settings hold', () => {
    expect(userMemoryLimits(undefined)).toEqual(DEFAULT_USER_MEMORY);
    expect(userMemoryLimits({ userMemory: { maxNotes: 5.9, maxNoteText: 5, maxGlossary: 100_000, maxMeaningText: Number.NaN, maxInjectedChars: undefined } })).toEqual({
      ...DEFAULT_USER_MEMORY, maxNotes: 5, maxNoteText: 40, maxGlossary: 500,
    });
  });

  it('keeps agent writes on unless the user switched them off', () => {
    expect(userMemoryWritesOn(undefined)).toBe(true);
    expect(userMemoryWritesOn({ userMemory: { agentWrites: false } })).toBe(false);
    expect(userMemoryWritesOn({ userMemory: { maxNotes: 3 } })).toBe(true);
  });
});

describe('notes', () => {
  it('saves a note, defaults its kind and refreshes the same text instead of duplicating it', () => {
    const store = tempStore();
    const first = store.addNote({ text: 'Prefers  short answers' });
    expect(first.merged).toBe(false);
    expect(first.note).toMatchObject({ kind: 'preference', by: 'agent' });
    expect(first.note.id).toMatch(/^U-[0-9a-f]{6}$/);
    const again = store.addNote({ text: 'prefers short answers', kind: 'style', by: 'user' });
    expect(again.merged).toBe(true);
    expect(again.note).toMatchObject({ id: first.note.id, kind: 'style', by: 'user' });
    expect(store.notes()).toHaveLength(1);
  });

  it('refuses an empty note, a long one, a secret and an unknown kind', () => {
    const store = tempStore({ maxNoteText: 50 });
    expect(status(() => store.addNote({ text: '   ' }))).toBe(400);
    expect(status(() => store.addNote({ text: 'x'.repeat(51) }))).toBe(400);
    expect(status(() => store.addNote({ text: 'my token: ghp_abcdefghijklmnopqrstuvwxyz0123456789' }))).toBe(400);
    expect(status(() => store.addNote({ text: 'fine', kind: 'mood' }))).toBe(400);
    expect(store.notes()).toEqual([]);
  });

  it('never evicts: a full memory refuses the next note until something is removed', () => {
    const store = tempStore({ maxNotes: 2 });
    const [a] = [store.addNote({ text: 'one' }), store.addNote({ text: 'two' })];
    expect(status(() => store.addNote({ text: 'three' }))).toBe(409);
    expect(store.notes().map((note) => note.text).sort()).toEqual(['one', 'two']);
    store.removeNote(a.note.id);
    expect(status(() => store.addNote({ text: 'three' }))).toBeNull();
  });

  it('a limit lowered below the count keeps every note and refuses new ones', () => {
    const file = path.join(dir, 'lowered.json');
    const wide = new UserMemoryStore(file, () => DEFAULT_USER_MEMORY);
    for (const text of ['a', 'b', 'c']) wide.addNote({ text });
    const narrow = new UserMemoryStore(file, () => ({ ...DEFAULT_USER_MEMORY, maxNotes: 1 }));
    expect(narrow.notes()).toHaveLength(3);
    expect(status(() => narrow.addNote({ text: 'd' }))).toBe(409);
  });

  it('rewrites a note, rejects a twin and a missing id', () => {
    const store = tempStore();
    const a = store.addNote({ text: 'alpha' }).note;
    const b = store.addNote({ text: 'beta' }).note;
    expect(store.updateNote(a.id, { text: 'alpha 2', kind: 'background', by: 'user' }).note).toMatchObject({ text: 'alpha 2', kind: 'background', by: 'user' });
    expect(status(() => store.updateNote(b.id, { text: 'ALPHA 2' }))).toBe(409);
    expect(status(() => store.updateNote('U-000000', { text: 'x' }))).toBe(404);
    expect(status(() => store.updateNote(a.id, {}))).toBe(400);
  });

  it('lists the most recently updated first and survives a damaged file', () => {
    const store = tempStore();
    const old = store.addNote({ text: 'old' }).note;
    store.addNote({ text: 'new' });
    const data = JSON.parse(fs.readFileSync(store.file, 'utf8')) as { notes: Array<{ id: string; updatedAt: string }> };
    data.notes.find((note) => note.id === old.id)!.updatedAt = '2020-01-01T00:00:00.000Z';
    fs.writeFileSync(store.file, JSON.stringify(data));
    expect(store.notes().map((note) => note.text)).toEqual(['new', 'old']);
    fs.writeFileSync(store.file, '{ not json');
    expect(store.notes()).toEqual([]);
    expect(store.glossary()).toEqual([]);
  });
});

describe('glossary', () => {
  it('keeps one entry per term: setting it again (any case) rewrites the meaning', () => {
    const store = tempStore();
    const first = store.setEntry({ term: 'Land', meaning: 'merge a worktree branch into main' });
    expect(first.merged).toBe(false);
    const again = store.setEntry({ term: 'land', meaning: 'merge a branch into main with land', by: 'user' });
    expect(again).toMatchObject({ merged: true, entry: { term: 'Land', meaning: 'merge a branch into main with land', by: 'user' } });
    expect(store.glossary()).toHaveLength(1);
  });

  it('finds an entry by its alias, and keeps the aliases unless new ones are given', () => {
    const store = tempStore();
    store.setEntry({ term: 'playbook', meaning: 'a staged workflow', aliases: ['stage run', 'Stage Run', 'flow'] });
    expect(store.glossary()[0]!.aliases).toEqual(['stage run', 'flow']);
    const viaAlias = store.setEntry({ term: 'FLOW', meaning: 'a staged workflow with gates' });
    expect(viaAlias.merged).toBe(true);
    expect(store.glossary()).toHaveLength(1);
    expect(store.glossary()[0]).toMatchObject({ term: 'playbook', meaning: 'a staged workflow with gates', aliases: ['stage run', 'flow'] });
    store.setEntry({ term: 'playbook', meaning: 'x', aliases: [] });
    expect(store.glossary()[0]!.aliases).toEqual([]);
  });

  it('refuses an alias that belongs to another entry, too many aliases and a secret', () => {
    const store = tempStore();
    store.setEntry({ term: 'gate', meaning: 'a check', aliases: ['check'] });
    expect(status(() => store.setEntry({ term: 'probe', meaning: 'a test run', aliases: ['Check'] }))).toBe(409);
    const many = Array.from({ length: MAX_ALIASES + 1 }, (_, index) => `alias ${index}`);
    expect(status(() => store.setEntry({ term: 'probe', meaning: 'a test run', aliases: many }))).toBe(400);
    expect(status(() => store.setEntry({ term: 'key', meaning: 'password: hunter2hunter2' }))).toBe(400);
    expect(status(() => store.setEntry({ term: '', meaning: 'x' }))).toBe(400);
    expect(status(() => store.setEntry({ term: 'x'.repeat(61), meaning: 'x' }))).toBe(400);
  });

  it('never evicts: a full glossary refuses a new term but still rewrites an existing one', () => {
    const store = tempStore({ maxGlossary: 2 });
    store.setEntry({ term: 'a', meaning: '1' });
    store.setEntry({ term: 'b', meaning: '2' });
    expect(status(() => store.setEntry({ term: 'c', meaning: '3' }))).toBe(409);
    expect(status(() => store.setEntry({ term: 'a', meaning: 'one' }))).toBeNull();
    expect(store.glossary().map((entry) => entry.term)).toEqual(['a', 'b']);
  });

  it('lists A to Z, renames an entry and refuses a rename onto another one', () => {
    const store = tempStore();
    store.setEntry({ term: 'zeta', meaning: 'z' });
    store.setEntry({ term: 'Alpha', meaning: 'a' });
    store.setEntry({ term: 'mid', meaning: 'm' });
    expect(store.glossary().map((entry) => entry.term)).toEqual(['Alpha', 'mid', 'zeta']);
    expect(store.updateEntry('mid', { term: 'middle', by: 'user' }).entry).toMatchObject({ term: 'middle', meaning: 'm', by: 'user' });
    expect(status(() => store.updateEntry('middle', { term: 'ZETA' }))).toBe(409);
    expect(status(() => store.updateEntry('nope', { meaning: 'x' }))).toBe(404);
  });

  it('removes an entry by term or alias, and clear drops notes and terms together', () => {
    const store = tempStore();
    store.setEntry({ term: 'gate', meaning: 'a check', aliases: ['check'] });
    store.addNote({ text: 'a note' });
    expect(store.removeEntry('CHECK').entry.term).toBe('gate');
    expect(status(() => store.removeEntry('gate'))).toBe(404);
    store.setEntry({ term: 'x', meaning: 'y' });
    expect(store.clear()).toBe(2);
    expect(store.state(undefined)).toMatchObject({ notes: [], glossary: [], injectedChars: 0 });
  });
});

describe('what a session is shown', () => {
  const build = (limits: Partial<UserMemoryLimits> = {}) => {
    const store = tempStore(limits);
    store.addNote({ text: 'Replies short, no preamble', kind: 'style' });
    store.setEntry({ term: 'land', meaning: 'merge a worktree branch into main', aliases: ['landing'] });
    return store;
  };

  it('lists the glossary first, then the notes with their ids', () => {
    const store = build();
    const text = userMemoryInstruction(store.notes(), store.glossary(), { limits: store.limits, tools: true, writes: true })!;
    expect(text).toMatch(/^<user_memory>/);
    expect(text).toMatch(/outrank it/);
    expect(text.indexOf('Glossary')).toBeLessThan(text.indexOf('Notes about them'));
    expect(text).toContain('land (also: landing): merge a worktree branch into main');
    expect(text).toMatch(/- U-[0-9a-f]{6} \[style\] Replies short, no preamble/);
    expect(text).toMatch(/user_memory_save, user_memory_update, user_memory_list, glossary_set and glossary_list/);
    // A fact is saved the first time it is told, not only once it repeats.
    expect(text).toMatch(/first time the person tells you or shows it to you/);
    expect(text).not.toMatch(/told you or showed you more than once/);
  });

  it('is read-only without agent writes, and says nothing when empty and read-only', () => {
    const store = build();
    const text = userMemoryInstruction(store.notes(), store.glossary(), { limits: store.limits, tools: true, writes: false })!;
    expect(text).not.toMatch(/user_memory_save/);
    expect(text).toMatch(/Settings > You/);
    expect(userMemoryInstruction([], [], { limits: DEFAULT_USER_MEMORY, tools: true, writes: false })).toBeNull();
    // Empty and writable: one line saying what to do about it, not just that it is empty.
    const empty = userMemoryInstruction([], [], { limits: DEFAULT_USER_MEMORY, tools: true, writes: true })!;
    expect(empty).toMatch(/Nothing is known yet/);
    expect(empty).toMatch(/save the first thing they tell you about themselves with user_memory_save/);
    expect(empty).toMatch(/glossary_set when they use a word you would not have guessed/);
  });

  it('leaves the least recently updated entries out when over the budget, and says how many', () => {
    const store = tempStore();
    for (let index = 0; index < 8; index += 1) store.addNote({ text: `note number ${index} ${'x'.repeat(60)}` });
    const data = JSON.parse(fs.readFileSync(store.file, 'utf8')) as { notes: Array<{ text: string; updatedAt: string }> };
    data.notes.forEach((note, index) => { note.updatedAt = new Date(Date.UTC(2026, 0, 1 + index)).toISOString(); });
    fs.writeFileSync(store.file, JSON.stringify(data));
    const { text, hidden } = userMemoryContext(store.notes(), store.glossary(), { ...DEFAULT_USER_MEMORY, maxInjectedChars: 500 });
    expect(hidden).toBeGreaterThan(0);
    expect(text).toContain('note number 7');
    expect(text).not.toContain('note number 0');
    expect(text).toMatch(new RegExp(`${hidden} older entr(?:y is|ies are) not shown`));
    expect(text.length).toBeLessThanOrEqual(500 + 200);
  });

  it('reports how much of the budget the next session uses', () => {
    const store = build({ maxInjectedChars: 1500 });
    const state = store.state({ userMemory: { agentWrites: false } });
    expect(state.agentWrites).toBe(false);
    expect(state.injectedChars).toBeGreaterThan(50);
    expect(state.limits.maxInjectedChars).toBe(1500);
    expect(state.defaults).toEqual(DEFAULT_USER_MEMORY);
  });
});

describe('the agent tools', () => {
  const bridgeOf = (store: UserMemoryStore, options: { enabled?: () => boolean; turn?: () => string | null; onWrite?: () => void } = {}) => userMemoryBridge({
    store: () => store,
    enabled: options.enabled ?? (() => true),
    turn: options.turn ?? (() => 'run-1'),
    onWrite: options.onWrite,
  });

  it('saves, rewrites and lists, and answers a refusal as text', () => {
    const store = tempStore({ maxNotes: 1 });
    let writes = 0;
    const bridge = bridgeOf(store, { onWrite: () => { writes += 1; } });
    expect(bridge.save({ text: 'Likes tables', kind: 'style' })).toMatch(/^Saved U-[0-9a-f]{6} \(style\)\. Notes: 1\/1\.$/);
    expect(bridge.save({ text: 'Something else' })).toMatch(/^Not saved: The user memory holds 1 of at most 1 notes/);
    const id = store.notes()[0]!.id;
    expect(bridge.update({ id, text: 'Likes tables, not bullets' })).toBe(`Updated ${id} [style] Likes tables, not bullets`);
    expect(bridge.update({ id: 'U-ffffff', text: 'x' })).toMatch(/^Not updated: There is no note/);
    expect(bridge.list()).toBe(`1/1 notes:\n${id} [style] Likes tables, not bullets`);
    expect(bridge.glossarySet({ term: 'land', meaning: 'merge into main' })).toBe('Added "land". Glossary: 1/100.');
    expect(bridge.glossarySet({ term: 'Land', meaning: 'merge into main, via worktree.mjs' })).toBe('Updated "land". Glossary: 1/100.');
    expect(bridge.glossaryList()).toBe('1/100 terms:\nland: merge into main, via worktree.mjs');
    expect(writes).toBe(4);
  });

  it('has no way to delete', () => {
    expect(Object.keys(bridgeOf(tempStore())).sort()).toEqual([
      'glossaryList', 'glossarySet', 'kinds', 'list', 'maxGlossary', 'maxMeaningText', 'maxNoteText', 'maxNotes', 'save', 'update',
    ]);
  });

  it('writes nothing while the user has agent writes switched off, but still lists', () => {
    const store = tempStore();
    store.addNote({ text: 'existing' });
    const bridge = bridgeOf(store, { enabled: () => false });
    expect(bridge.save({ text: 'new' })).toMatch(/switched off agent writes/);
    expect(bridge.glossarySet({ term: 'a', meaning: 'b' })).toMatch(/switched off agent writes/);
    expect(store.notes()).toHaveLength(1);
    expect(bridge.list()).toMatch(/existing/);
  });

  it('caps the writes of one turn, and a new turn starts again', () => {
    const store = tempStore({ maxNotes: 200 });
    let turn = 'run-1';
    const bridge = bridgeOf(store, { turn: () => turn });
    for (let index = 0; index < MAX_TURN_MEMORY_WRITES; index += 1) expect(bridge.save({ text: `note ${index}` })).toMatch(/^Saved/);
    expect(bridge.save({ text: 'one too many' })).toMatch(/already changed the user memory/);
    turn = 'run-2';
    expect(bridge.save({ text: 'next turn' })).toMatch(/^Saved/);
  });

  it('is marked untrusted when it lists, and a tainted session must ask before it writes', () => {
    expect(resultIsUntrusted('user_memory_list')).toBe(true);
    expect(resultIsUntrusted('glossary_list')).toBe(true);
    const state = { sources: ['web_fetch https://example.com'], hosts: new Set<string>() };
    const context = { cwd: dir };
    for (const name of ['user_memory_save', 'user_memory_update', 'glossary_set']) {
      expect(taintReason(name, { text: 'x' }, state, context)).toMatch(/personal memory/);
    }
    expect(taintReason('user_memory_list', {}, state, context)).toBeNull();
    expect(taintReason('user_memory_save', { text: 'x' }, { sources: [], hosts: new Set<string>() }, context)).toBeNull();
  });
});
