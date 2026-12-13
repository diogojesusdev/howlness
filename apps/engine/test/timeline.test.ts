import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { textOfContent, thinkingOfContent, TimelineStore } from '../src/timeline.js';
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

    store.flush();
    // a fresh store reads the file from disk, where the replacement is a later line
    const items = new TimelineStore().list('s3');
    expect(items.map((item) => item.id)).toEqual(['u1', 't1', 'a1']);
    const tool = items[1]!;
    expect(tool.kind).toBe('tool');
    if (tool.kind === 'tool') expect(tool.resultText).toBe('finished');
  });
});

describe('TimelineStore writes', () => {
  const stamp = () => new Date().toISOString();

  it('writes a burst of appends and replacements as one append per session, after a short wait', () => {
    vi.useFakeTimers();
    try {
      const append = vi.spyOn(fs, 'appendFileSync');
      const store = new TimelineStore();
      store.append('w1', { kind: 'user', id: 'u1', at: stamp(), text: 'go' });
      store.append('w1', { kind: 'tool', id: 't1', at: stamp(), callId: 'c1', name: 'bash', title: 'ls' });
      store.replace('w1', { kind: 'tool', id: 't1', at: stamp(), callId: 'c1', name: 'bash', title: 'ls', ok: true, resultText: 'done' });
      store.append('w2', { kind: 'user', id: 'u2', at: stamp(), text: 'other' });
      expect(append).not.toHaveBeenCalled();
      expect(store.list('w1')).toHaveLength(2);
      vi.advanceTimersByTime(100);
      const writes = append.mock.calls.filter(([file]) => String(file).includes('.timeline.jsonl'));
      expect(writes).toHaveLength(2);
      expect(new TimelineStore().list('w1').map((item) => item.id)).toEqual(['u1', 't1']);
      append.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it('hands over what is waiting when the file is asked for, and drops it when the session is removed', () => {
    const store = new TimelineStore();
    store.append('w3', { kind: 'user', id: 'u1', at: stamp(), text: 'secret-free' });
    expect(fs.readFileSync(store.file('w3'), 'utf8')).toContain('secret-free');
    store.append('w4', { kind: 'user', id: 'u1', at: stamp(), text: 'gone soon' });
    store.remove('w4');
    store.flush();
    expect(fs.existsSync(store.file('w4'))).toBe(false);
  });
});

describe('message content', () => {
  const content = [
    { type: 'thinking', thinking: 'The first step is to read the code.' },
    { type: 'text', text: 'Here is the answer.' },
    { type: 'toolCall', id: 'c1', name: 'read', arguments: {} },
  ];

  it('keeps reasoning out of the answer text', () => {
    expect(textOfContent(content)).toBe('Here is the answer.');
  });

  it('collects the reasoning on its own', () => {
    expect(thinkingOfContent(content)).toBe('The first step is to read the code.');
    expect(thinkingOfContent('a plain tool result')).toBe('');
  });

  it('joins several blocks of the same kind', () => {
    const blocks = [
      { type: 'thinking', thinking: 'First I look.' },
      { type: 'thinking', thinking: '  ' },
      { type: 'thinking', thinking: 'Then I answer.' },
      { type: 'text', text: 'One.' },
      { type: 'text', text: 'Two.' },
    ];
    expect(thinkingOfContent(blocks)).toBe('First I look.\n\nThen I answer.');
    expect(textOfContent(blocks)).toBe('One.\nTwo.');
  });

  it('takes a plain string as the answer', () => {
    expect(textOfContent('just text')).toBe('just text');
    expect(thinkingOfContent(undefined)).toBe('');
  });
});
