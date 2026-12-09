import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import {
  MAX_MEMORY_TEXT,
  MAX_TURN_MEMORY_WRITES,
  memoryBridge,
  memoryInstruction,
  MemoryStore,
  OpenSpecMemory,
  TOO_MANY_MEMORY_WRITES,
} from '../../src/features/openspec/memory.js';
import { tempDir } from '../helpers/tmp.js';

let dir = '';
let previous: string | undefined;
let count = 0;

beforeAll(() => {
  dir = tempDir('openspec-memory-');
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
    raw.memories.push({ id: 'nope', text: 'x', priority: 'high' }, { id: 'M-abcdef', text: 'from MAI', priority: 'low', by: 'copilot' });
    fs.writeFileSync(store.file, JSON.stringify(raw));
    expect(reread.list().map((item) => [item.id, item.by])).toEqual([[saved.id, 'agent'], ['M-abcdef', 'agent']]);
    fs.writeFileSync(store.file, 'not json');
    expect(reread.list()).toEqual([]);
  });

  it('keeps one file per folder under the data dir, and removes it with the folder', () => {
    const memory = new OpenSpecMemory();
    const store = memory.store('scope_a');
    expect(store.file).toBe(path.join(dir, 'data', 'openspec', 'memory', 'scope_a.json'));
    store.add({ text: 'only in a' });
    expect(memory.store('scope_b').list()).toEqual([]);
    expect(memory.store('scope_a').state()).toMatchObject({ max: 40, maxText: MAX_MEMORY_TEXT, priorities: ['low', 'normal', 'high'] });
    memory.remove('scope_a');
    expect(fs.existsSync(store.file)).toBe(false);
    expect(() => memory.store('../x')).toThrow('Invalid scope id');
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
    expect(memoryInstruction([])).toMatch(/Your memory is empty \(0\/40\)\./);
    const notes = [
      { id: 'M-aaaaaa', priority: 'high' as const, text: 'Always X', by: 'user' as const, createdAt: '', updatedAt: '' },
      { id: 'M-bbbbbb', priority: 'low' as const, text: 'Maybe Y', by: 'agent' as const, createdAt: '', updatedAt: '' },
    ];
    const text = memoryInstruction(notes);
    expect(text).toMatch(/Your memory now \(2\/40\):\nM-aaaaaa \[high\] Always X\nM-bbbbbb \[low\] Maybe Y/);
    expect(text).toMatch(/memory_save, memory_update, memory_delete and memory_list/);
    const readOnly = memoryInstruction(notes, { tools: false });
    expect(readOnly).not.toMatch(/memory_save/);
    expect(readOnly).toMatch(/Memory section/);
    expect(readOnly).toMatch(/M-aaaaaa \[high\] Always X/);
  });
});

describe('memory in sessions (registerOpenSpec)', () => {
  it('is shown to and kept by tagged sessions in an OpenSpec root only', async () => {
    const { registerOpenSpec } = await import('../../src/features/openspec/index.js');
    const { collectToolHostExtensions } = await import('../../src/sessions.js');
    type Contributor = (input: { record: Record<string, unknown>; scope: Scope | null }) => unknown;
    const prompts: Contributor[] = [];
    const toolHosts: Contributor[] = [];
    const server = new Proxy({}, { get: (_target, _key, receiver) => () => receiver });
    const published: unknown[] = [];
    const root = path.join(dir, 'store');
    const openspecScope: Scope = {
      id: 'scope_mem', kind: 'folder', label: 'store', path: root, addedAt: '2026-12-01T00:00:00Z',
      openspec: { root, storeId: null, schema: 'spec-driven', activeChanges: 0, cli: null },
    };
    const plainScope: Scope = { id: 'scope_plain', kind: 'folder', label: 'plain', path: dir, addedAt: '2026-12-01T00:00:00Z' };
    const feature = registerOpenSpec(server as never, {
      scopes: { use: () => undefined, get: (id: string) => (id === openspecScope.id ? openspecScope : null) } as never,
      hub: { publish: (event: unknown) => published.push(event), subscribe: () => () => undefined } as never,
      settings: { get: () => ({}) } as never,
      sessions: {
        addPromptContributor: (fn: Contributor) => { prompts.push(fn); return () => undefined; },
        addToolHostContributor: (fn: Contributor) => { toolHosts.push(fn); return () => undefined; },
        addReportContributor: () => () => undefined,
        addRemoveListener: () => () => undefined,
      } as never,
    });
    try {
      feature.memory.store(openspecScope.id).add({ text: 'The API runs on port 4777', priority: 'high', by: 'user' });
      const tagged = { id: 's1', scopeId: openspecScope.id, kind: 'work', backend: 'openrouter', openspec: { change: 'add-x', stage: 'Apply' } };
      const untagged = { id: 's2', scopeId: openspecScope.id, kind: 'work', backend: 'openrouter' };
      const promptsFor = (record: Record<string, unknown>, scope: Scope | null) => prompts.map((fn) => fn({ record, scope })).filter((text): text is string => typeof text === 'string');
      // Through the core's merge, so a key it does not copy would fail here.
      const toolsFor = (record: Record<string, unknown>, scope: Scope | null) => collectToolHostExtensions(toolHosts as never, { record: record as never, scope }) as Record<string, unknown>;

      expect(promptsFor(tagged, openspecScope).join('\n')).toMatch(/<openspec_memory>[\s\S]*\[high\] The API runs on port 4777/);
      expect(promptsFor(untagged, openspecScope).join('\n')).not.toMatch(/openspec_memory|port 4777/);
      expect(promptsFor({ ...tagged, scopeId: plainScope.id }, plainScope).join('\n')).not.toMatch(/port 4777/);
      // Copilot sessions have no howlness tools: they get the notes read-only.
      expect(promptsFor({ ...tagged, backend: 'copilot' }, openspecScope).join('\n')).toMatch(/You cannot change them from this session/);

      expect(toolsFor(untagged, openspecScope).memory).toBeUndefined();
      expect(toolsFor(tagged, plainScope).memory).toBeUndefined();
      const bridge = toolsFor(tagged, openspecScope).memory as ReturnType<typeof memoryBridge>;
      expect(bridge.save({ text: 'Use pnpm, not npm' })).toMatch(/^Saved /);
      expect(feature.memory.store(openspecScope.id).list().map((item) => item.text)).toEqual(['The API runs on port 4777', 'Use pnpm, not npm']);
      expect(published).toContainEqual(expect.objectContaining({ type: 'openspec.changed', scopeId: openspecScope.id, change: null }));
    } finally {
      feature.dispose();
    }
    // Importing the whole feature is slow on a loaded machine.
  }, 60_000);
});
