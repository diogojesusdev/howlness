import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentMemory, Scope } from '@howlness/protocol';
import { collectToolHostExtensions } from '../src/sessions.js';
import {
  isMemoryId,
  MAX_MEMORY_TEXT,
  MAX_TURN_MEMORY_WRITES,
  memoryBridge,
  memoryInstruction,
  MemoryStore,
  MemoryTurns,
  ScopeMemory,
  sortMemories,
  TOO_MANY_MEMORY_WRITES,
} from '../src/memory.js';
import { paths } from '../src/paths.js';
import { tempDir } from './helpers/tmp.js';

/**
 * The agent memory of a scope (5.1). Every repo and folder has one under
 * `<dataDir>/memory/<scopeId>.json` — an OpenSpec store is only a folder that
 * also has stages — and the memory is a bounded cache where an agent may only
 * drop what it outranks.
 */
let dir = '';
let previous: string | undefined;
let count = 0;

beforeAll(() => {
  dir = tempDir('memory-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = path.join(dir, 'data');
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dir, { recursive: true, force: true });
});

const tempStore = (max?: number) => {
  count += 1;
  return new MemoryStore(path.join(dir, `store-${count}`, 'memory.json'), max ? { max } : {});
};
const status = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { status?: number }).status;
  }
  return null;
};

describe('MemoryStore', () => {
  it('refreshes the same text (any case or spacing) instead of duplicating it', () => {
    const store = tempStore();
    const first = store.add({ text: 'Use  port 4777' });
    const again = store.add({ text: 'use port 4777', priority: 'high' });
    expect(again.merged).toBe(true);
    expect(again.memory.id).toBe(first.memory.id);
    expect(store.list()).toHaveLength(1);
    expect(store.list()[0]).toMatchObject({ priority: 'high', text: 'Use port 4777', by: 'agent' });
  });

  it('evicts the lowest priority, oldest first, when full, and never a higher one', () => {
    const store = tempStore(3);
    const high = store.add({ text: 'h', priority: 'high' }).memory;
    const lowOld = store.add({ text: 'l1', priority: 'low' }).memory;
    store.add({ text: 'l2', priority: 'low' });
    const { evicted } = store.add({ text: 'n', priority: 'normal' });
    expect(evicted.map((item) => item.id)).toEqual([lowOld.id]);
    expect(store.list().some((item) => item.id === high.id)).toBe(true);
    store.add({ text: 'n2', priority: 'normal' });
    store.add({ text: 'h2', priority: 'high' });
    store.add({ text: 'h3', priority: 'high' });
    expect(status(() => store.add({ text: 'n3', priority: 'normal' }))).toBe(409);
    expect(store.list()).toHaveLength(3);
  });

  it('clears every note at once, whatever the priority', () => {
    const store = tempStore();
    store.add({ text: 'one', priority: 'high' });
    store.add({ text: 'two', priority: 'low' });
    expect(store.clear()).toBe(2);
    expect(store.list()).toEqual([]);
    expect(store.clear()).toBe(0);
  });

  it('updates text and priority; an agent cannot delete above a lower priority, the user can', () => {
    const store = tempStore();
    const a = store.add({ text: 'a', priority: 'high' }).memory;
    const b = store.add({ text: 'b', priority: 'low' }).memory;
    store.update(b.id, { text: 'b2', priority: 'normal', by: 'user' });
    expect(store.list().find((item) => item.id === b.id)).toMatchObject({ text: 'b2', priority: 'normal', by: 'user' });
    expect(status(() => store.update(b.id, { text: 'A' }))).toBe(409);
    expect(status(() => store.update(b.id, {}))).toBe(400);
    expect(status(() => store.remove(a.id))).toBe(409);
    store.remove(a.id, { force: true });
    store.remove(b.id);
    expect(store.list()).toEqual([]);
    expect(status(() => store.remove('M-000000'))).toBe(404);
  });

  it('rejects empty, too long and secret-looking text and unknown priorities; sorts by priority then recency', () => {
    const store = tempStore();
    expect(status(() => store.add({ text: '   ' }))).toBe(400);
    expect(status(() => store.add({ text: 'x'.repeat(MAX_MEMORY_TEXT + 1) }))).toBe(400);
    expect(status(() => store.add({ text: 'password=hunter2hunter2' }))).toBe(400);
    expect(status(() => store.add({ text: 'key ghp_abcdefghijklmnopqrstuvwxyz0123' }))).toBe(400);
    expect(status(() => store.add({ text: 'ok', priority: 'urgent' }))).toBe(400);
    store.add({ text: 'low one', priority: 'low' });
    store.add({ text: 'high one', priority: 'high' });
    store.add({ text: 'normal one' });
    expect(store.list().map((item) => item.priority)).toEqual(['high', 'normal', 'low']);
  });

  it('persists to its file and drops entries a hand edit broke', () => {
    const store = tempStore();
    const saved = store.add({ text: 'Run npm test before pushing', priority: 'high' }).memory;
    const reread = new MemoryStore(store.file);
    expect(reread.list()).toEqual([saved]);
    const raw = JSON.parse(fs.readFileSync(store.file, 'utf8')) as { memories: unknown[] };
    raw.memories.push({ id: 'nope', text: 'x', priority: 'high' }, { id: 'M-abcdef', text: 'from the legacy tool', priority: 'low', by: 'copilot' });
    fs.writeFileSync(store.file, JSON.stringify(raw));
    expect(reread.list().map((item) => [item.id, item.by])).toEqual([[saved.id, 'agent'], ['M-abcdef', 'agent']]);
    fs.writeFileSync(store.file, 'not json');
    expect(reread.list()).toEqual([]);
  });
});

describe('ScopeMemory', () => {
  it('keeps one file per scope under the data dir, and removes it with the scope', () => {
    const memory = new ScopeMemory();
    const store = memory.store('scope_a');
    expect(store.file).toBe(path.join(dir, 'data', 'memory', 'scope_a.json'));
    expect(store.file).toBe(path.join(paths.memory(), 'scope_a.json'));
    store.add({ text: 'only in a' });
    expect(memory.store('scope_b').list()).toEqual([]);
    expect(memory.store('scope_a').state()).toMatchObject({ max: 40, maxText: MAX_MEMORY_TEXT, priorities: ['low', 'normal', 'high'] });
    memory.remove('scope_a');
    expect(fs.existsSync(store.file)).toBe(false);
    expect(() => memory.store('../x')).toThrow('Invalid scope id');
    // An id that was never written is not an error.
    expect(() => memory.remove('scope_never')).not.toThrow();
  });

  it('carries a memory saved before the generalization (under openspec/memory) over once', () => {
    const legacyDir = path.join(dir, 'data', 'openspec', 'memory');
    fs.mkdirSync(legacyDir, { recursive: true });
    const note: AgentMemory = {
      id: 'M-01d001', text: 'Old note', priority: 'high', by: 'user',
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
    };
    fs.writeFileSync(path.join(legacyDir, 'scope_legacy.json'), JSON.stringify({ memories: [note] }));
    const memory = new ScopeMemory();
    expect(memory.store('scope_legacy').list()).toEqual([note]);
    // The new file is the one it reads from then on: editing it is not undone by the import.
    memory.store('scope_legacy').update('M-01d001', { text: 'Newer note' });
    expect(memory.store('scope_legacy').list()[0]!.text).toBe('Newer note');
  });
});

describe('sortMemories', () => {
  it('orders high to low, then the most recently updated first', () => {
    const note = (id: string, priority: AgentMemory['priority'], at: string): AgentMemory =>
      ({ id, text: id, priority, by: 'agent', createdAt: at, updatedAt: at });
    const sorted = sortMemories([
      note('M-aaaaa1', 'low', '2026-01-03T00:00:00.000Z'),
      note('M-aaaaa2', 'high', '2026-01-01T00:00:00.000Z'),
      note('M-aaaaa3', 'high', '2026-01-02T00:00:00.000Z'),
    ]);
    expect(sorted.map((item) => item.id)).toEqual(['M-aaaaa3', 'M-aaaaa2', 'M-aaaaa1']);
  });

  it('recognises only the ids it issues', () => {
    expect(isMemoryId('M-abcdef')).toBe(true);
    expect(isMemoryId('M-ABCDEF')).toBe(false);
    expect(isMemoryId('m-abcdef')).toBe(false);
    expect(isMemoryId(null)).toBe(false);
  });
});

describe('memory tools', () => {
  it('save, list, update and delete through the bridge, with the real outcome as text', () => {
    const store = tempStore();
    let writes = 0;
    const bridge = memoryBridge({ store: () => store, turn: () => 'run-1', onWrite: () => { writes += 1; } });
    expect(bridge.list()).toBe('No memories yet (0/40).');
    expect(bridge.save({ text: 'Run npm test first', priority: 'high' })).toMatch(/^Saved M-[0-9a-f]{6} \(high\)\. Memory: 1\/40\.$/);
    const id = store.list()[0]!.id;
    expect(bridge.save({ text: 'run npm test first' })).toBe(`Already saved as ${id}; refreshed it (high). Memory: 1/40.`);
    expect(bridge.list()).toBe(`1/40 memories:\n${id} [high] Run npm test first`);
    expect(bridge.update({ id, text: 'Run npm test' })).toBe(`Updated ${id} [high] Run npm test`);
    expect(bridge.remove({ id: 'M-nope00' })).toBe('Not deleted: There is no memory M-nope00. memory_list shows the ids.');
    expect(bridge.save({ text: '' })).toBe('Not saved: The memory text is empty.');
    expect(bridge.remove({ id: ` ${id} ` })).toBe(`Deleted ${id}. Memory: 0/40.`);
    // Only writes that happened count.
    expect(writes).toBe(4);
  });

  it('says what it removed to make room', () => {
    const store = tempStore(1);
    const low = store.add({ text: 'nice to know', priority: 'low' }).memory;
    const bridge = memoryBridge({ store: () => store, turn: () => 'run-1' });
    expect(bridge.save({ text: 'must do', priority: 'high' })).toBe(`Saved ${store.list()[0]!.id} (high). Memory: 1/1. Removed to make room: ${low.id} [low] nice to know`);
  });

  it(`allows ${MAX_TURN_MEMORY_WRITES} writes per turn, and more in the next turn`, () => {
    const store = tempStore();
    let turn = 'run-1';
    const bridge = memoryBridge({ store: () => store, turn: () => turn });
    for (let i = 0; i < MAX_TURN_MEMORY_WRITES; i += 1) bridge.save({ text: `fact ${i}` });
    expect(bridge.save({ text: 'one more' })).toBe(TOO_MANY_MEMORY_WRITES);
    expect(bridge.list()).toMatch(/^12\/40 memories:/);
    turn = 'run-2';
    expect(bridge.save({ text: 'one more' })).toMatch(/^Saved /);
  });

  it('memoryInstruction lists the notes as given, says when empty, and is read-only without tools', () => {
    expect(memoryInstruction([])).toMatch(/<agent_memory>[\s\S]*Your memory is empty \(0\/40\)\.[\s\S]*<\/agent_memory>/);
    const notes: AgentMemory[] = [
      { id: 'M-aaaaaa', priority: 'high', text: 'Always X', by: 'user', createdAt: '', updatedAt: '' },
      { id: 'M-bbbbbb', priority: 'low', text: 'Maybe Y', by: 'agent', createdAt: '', updatedAt: '' },
    ];
    const text = memoryInstruction(notes);
    expect(text).toMatch(/Your memory now \(2\/40\):\nM-aaaaaa \[high\] Always X\nM-bbbbbb \[low\] Maybe Y/);
    expect(text).toMatch(/memory_save, memory_update, memory_delete and memory_list/);
    const readOnly = memoryInstruction(notes, { tools: false });
    expect(readOnly).not.toMatch(/memory_save/);
    expect(readOnly).toMatch(/Memory tab/);
    expect(readOnly).toMatch(/M-aaaaaa \[high\] Always X/);
  });
});

describe('memory in every scope (main.ts wiring)', () => {
  it('gives a plain folder — no OpenSpec root — the memory and its tools', () => {
    type Contributor = (input: { record: Record<string, unknown>; scope: Scope | null }) => unknown;
    const prompts: Contributor[] = [];
    const toolHosts: Contributor[] = [];
    // The same two contributors main.ts registers, against the scratch data dir.
    const memory = new ScopeMemory();
    const turns = new MemoryTurns();
    prompts.push(({ record, scope }) => {
      if (!scope) return null;
      const store = memory.store(scope.id);
      return memoryInstruction(store.list(), { tools: record.backend !== 'copilot', max: store.max });
    });
    toolHosts.push(({ record, scope }) => {
      if (!scope) return null;
      return {
        memory: memoryBridge({
          store: () => memory.store(record.scopeId as string),
          turn: () => turns.current(record.id as string),
        }),
      };
    });
    const scope: Scope = { id: 'scope_plain', kind: 'folder', label: 'plain', path: dir, addedAt: '2026-12-01T00:00:00Z' };
    const record = { id: 's1', scopeId: scope.id, kind: 'work', backend: 'openrouter' };
    const promptFor = (input: { record: Record<string, unknown>; scope: Scope | null }) =>
      prompts.map((fn) => fn(input)).filter((value): value is string => typeof value === 'string').join('\n');
    // Through the real merge, so a key it does not copy would fail here.
    const toolsFor = (input: { record: Record<string, unknown>; scope: Scope | null }) =>
      collectToolHostExtensions(toolHosts as never, input as never) as Record<string, unknown>;

    memory.store(scope.id).add({ text: 'The API runs on port 4777', priority: 'high', by: 'user' });

    expect(promptFor({ record, scope })).toMatch(/<agent_memory>[\s\S]*\[high\] The API runs on port 4777/);
    // A session tied to no scope is told nothing and gets no tools.
    expect(promptFor({ record, scope: null })).toBe('');
    expect(toolsFor({ record, scope: null }).memory).toBeUndefined();
    // The Copilot CLI backend has no howlness tools: it reads the notes only.
    expect(promptFor({ record: { ...record, backend: 'copilot' }, scope })).toMatch(/You cannot change them from this session/);

    const bridge = toolsFor({ record, scope }).memory as ReturnType<typeof memoryBridge>;
    turns.started('s1', 'run-1');
    expect(bridge.save({ text: 'Use pnpm, not npm' })).toMatch(/^Saved /);
    expect(memory.store(scope.id).list().map((item) => item.text)).toEqual(['The API runs on port 4777', 'Use pnpm, not npm']);

    memory.remove(scope.id);
    expect(fs.existsSync(path.join(dir, 'data', 'memory', `${scope.id}.json`))).toBe(false);
  });
});
