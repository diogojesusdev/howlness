import { beforeEach, describe, expect, it } from 'vitest';
import {
  focusKey,
  focusOwner,
  focusRequest,
  parseFocusRequests,
  readFocusRequests,
  recordFocus,
  withoutFocus,
  withoutFocusFor,
  writeFocusRequests,
} from './artifactFocus';

let data: Map<string, string>;

/** The unit environment is plain Node: a small localStorage stands in for the browser's. */
beforeEach(() => {
  data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
});

describe('which session a focus request speaks for', () => {
  it('is the one that published the artifact, else the one that last edited it', () => {
    expect(focusOwner({ sessionId: 's1', lastEditor: { by: 'ai', sessionId: 's2', at: 'now' } })).toBe('s1');
    expect(focusOwner({ sessionId: null, lastEditor: { by: 'ai', sessionId: 's2', at: 'now' } })).toBe('s2');
  });

  it('is nobody for an artifact with no session at all', () => {
    expect(focusOwner({ sessionId: null, lastEditor: { by: 'user', sessionId: null, at: 'now' } })).toBeNull();
    expect(focusOwner({ sessionId: null, lastEditor: { by: 'user', at: 'now' } })).toBeNull();
  });
});

describe('the focus request waiting for a session', () => {
  it('is recorded per session, and the last one wins', () => {
    let requests = recordFocus({}, 's1', 'art_a');
    requests = recordFocus(requests, 's2', 'art_b');
    requests = recordFocus(requests, 's1', 'art_c');
    expect(requests).toEqual({ s1: 'art_c', s2: 'art_b' });
    expect(focusRequest(requests, 's1')).toBe('art_c');
    expect(focusRequest(requests, 's2')).toBe('art_b');
  });

  it('is nobody’s for another session or with no session at all', () => {
    const requests = recordFocus({}, 's1', 'art_a');
    expect(focusRequest(requests, 's2')).toBeNull();
    expect(focusRequest(requests, null)).toBeNull();
  });

  it('keeps the list it was given when nothing changes', () => {
    const requests = recordFocus({}, 's1', 'art_a');
    expect(recordFocus(requests, 's1', 'art_a')).toBe(requests);
    expect(recordFocus(requests, '', 'art_b')).toBe(requests);
    expect(recordFocus(requests, 's1', '')).toBe(requests);
  });

  it('is used once: applying it leaves nothing behind', () => {
    const requests = recordFocus(recordFocus({}, 's1', 'art_a'), 's2', 'art_b');
    const after = withoutFocus(requests, 's1');
    expect(after).toEqual({ s2: 'art_b' });
    expect(focusRequest(after, 's1')).toBeNull();
    expect(withoutFocus(after, 's1')).toBe(after);
  });

  it('goes when its session is deleted or archived', () => {
    const requests = recordFocus(recordFocus({}, 's1', 'art_a'), 's2', 'art_b');
    expect(withoutFocusFor(requests, ['s1', 's3'])).toEqual({ s2: 'art_b' });
    expect(withoutFocusFor(requests, [])).toBe(requests);
  });
});

describe('remembering the requests across a reload', () => {
  it('reads back what it wrote', () => {
    writeFocusRequests({ s1: 'art_a', s2: 'art_b' });
    expect(readFocusRequests()).toEqual({ s1: 'art_a', s2: 'art_b' });
  });

  it('keeps nothing when the last request was applied', () => {
    writeFocusRequests({ s1: 'art_a' });
    writeFocusRequests({});
    expect(data.has(focusKey())).toBe(false);
    expect(readFocusRequests()).toEqual({});
  });

  it('drops what it cannot read instead of failing', () => {
    expect(parseFocusRequests(null)).toEqual({});
    expect(parseFocusRequests('not json')).toEqual({});
    expect(parseFocusRequests('["a"]')).toEqual({});
    expect(parseFocusRequests('"s1"')).toEqual({});
    expect(parseFocusRequests(JSON.stringify({ s1: 'art_a', s2: '', s3: 3, '': 'art_d' }))).toEqual({ s1: 'art_a' });
    data.set(focusKey(), '{"s1": ');
    expect(readFocusRequests()).toEqual({});
  });

  it('survives storage being unavailable', () => {
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: () => { throw new Error('locked'); },
      setItem: () => { throw new Error('locked'); },
      removeItem: () => { throw new Error('locked'); },
    };
    expect(readFocusRequests()).toEqual({});
    expect(() => writeFocusRequests({ s1: 'art_a' })).not.toThrow();
  });
});
