import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TimelineStore } from '../src/timeline.js';
import { tempDir } from './helpers/tmp.js';

let dir = '';

beforeEach(() => {
  dir = tempDir('timeline-');
  // the store writes under the app data dir; point it at the temp folder
  process.env.HOWLNESS_DATA_DIR = dir;
});

afterEach(() => {
  delete process.env.HOWLNESS_DATA_DIR;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('TimelineStore', () => {
  it('appends, reads and replaces items', () => {
    const store = new TimelineStore();
    store.append('s1', { kind: 'user', id: 'u1', at: new Date().toISOString(), text: 'hello' });
    store.append('s1', { kind: 'tool', id: 't1', at: new Date().toISOString(), callId: 'c1', name: 'bash', title: 'ls' });
    expect(store.list('s1')).toHaveLength(2);
    store.replace('s1', { kind: 'tool', id: 't1', at: new Date().toISOString(), callId: 'c1', name: 'bash', title: 'ls', ok: true, resultText: 'done' });
    const items = store.list('s1');
    expect(items).toHaveLength(2);
    const tool = items[1]!;
    expect(tool.kind).toBe('tool');
    if (tool.kind === 'tool') expect(tool.resultText).toBe('done');
  });

  it('removes a timeline', () => {
    const store = new TimelineStore();
    store.append('s2', { kind: 'user', id: 'u1', at: new Date().toISOString(), text: 'x' });
    store.remove('s2');
    expect(store.list('s2')).toHaveLength(0);
  });

  it('persists an appended replacement and keeps the original position', () => {
    const store = new TimelineStore();
    store.append('s3', { kind: 'user', id: 'u1', at: new Date().toISOString(), text: 'hello' });
    store.append('s3', { kind: 'tool', id: 't1', at: new Date().toISOString(), callId: 'c1', name: 'bash', title: 'ls' });
    store.append('s3', { kind: 'assistant', id: 'a1', at: new Date().toISOString(), text: 'done' });
    store.replace('s3', { kind: 'tool', id: 't1', at: new Date().toISOString(), callId: 'c1', name: 'bash', title: 'ls', ok: true, resultText: 'finished' });

    // a fresh store reads the file from disk, where the replacement is a later line
    const items = new TimelineStore().list('s3');
    expect(items.map((item) => item.id)).toEqual(['u1', 't1', 'a1']);
    const tool = items[1]!;
    expect(tool.kind).toBe('tool');
    if (tool.kind === 'tool') expect(tool.resultText).toBe('finished');
  });
});
