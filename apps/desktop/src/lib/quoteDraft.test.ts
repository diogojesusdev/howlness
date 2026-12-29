import { describe, expect, it } from 'vitest';
import { sendableQuotes, withQuote } from './quoteDraft';

describe('withQuote', () => {
  it('adds a quote with its note and source at the end of the strip', () => {
    const list = withQuote([{ text: 'one' }], ' two ', 100, 10, { note: ' why? ', author: 'agent', source: 'item-2' });
    expect(list).toEqual([{ text: 'one' }, { text: 'two', note: 'why?', author: 'agent', source: 'item-2' }]);
  });

  it('keeps one row for the same text, adding a new note to the one it has', () => {
    const start = [{ text: 'same', note: 'first' }];
    expect(withQuote(start, 'same', 100, 10)).toBe(start);
    expect(withQuote(start, 'same', 100, 10, { note: 'second' })).toEqual([{ text: 'same', note: 'first\nsecond' }]);
    expect(withQuote([{ text: 'same' }], 'same', 100, 10, { note: 'only' })).toEqual([{ text: 'same', note: 'only' }]);
  });

  it('cuts a long text, ignores an empty one and refuses past the cap', () => {
    expect(withQuote([], 'abcdef', 3, 10)).toEqual([{ text: 'abc…' }]);
    const start = [{ text: 'a' }];
    expect(withQuote(start, '   ', 100, 1)).toBe(start);
    expect(withQuote(start, 'b', 100, 1)).toBeNull();
  });
});

describe('sendableQuotes', () => {
  it('drops blank notes and turns old string quotes into objects', () => {
    expect(sendableQuotes(['old', { text: 'new', note: '  ' }, { text: ' ' }])).toEqual([{ text: 'old' }, { text: 'new' }]);
  });
});
