import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { appendQuote, foldCancelled, quoteBlock } from './messageActions';

const user = (id: string, text: string): TimelineItem => ({ kind: 'user', id, at: '2026-01-01T00:00:00Z', text });
const cancelled = (id: string, text: string): TimelineItem => ({ kind: 'cancelled', id, at: '2026-01-01T00:00:01Z', text });
const assistant = (id: string, text: string): TimelineItem => ({ kind: 'assistant', id, at: '2026-01-01T00:00:01Z', text });

describe('quoteBlock', () => {
  it('prefixes every line and keeps blank lines inside the quote', () => {
    expect(quoteBlock('one\n\ntwo')).toBe('> one\n>\n> two');
  });
  it('normalises CRLF and trailing whitespace', () => {
    expect(quoteBlock('a\r\nb\n\n')).toBe('> a\n> b');
  });
  it('is empty for blank text', () => {
    expect(quoteBlock('  \n ')).toBe('');
  });
});

describe('appendQuote', () => {
  it('starts an empty draft with the quote and room to type', () => {
    expect(appendQuote('', 'hello\nworld')).toBe('> hello\n> world\n\n');
  });
  it('appends after an existing draft without clobbering it', () => {
    expect(appendQuote('my note  \n', 'hi')).toBe('my note\n\n> hi\n\n');
  });
  it('stacks a second quote under the first', () => {
    expect(appendQuote(appendQuote('', 'a'), 'b')).toBe('> a\n\n> b\n\n');
  });
  it('leaves the draft alone for an empty message', () => {
    expect(appendQuote('draft', '  ')).toBe('draft');
  });
});

describe('foldCancelled', () => {
  it('merges a cancelled record into the prompt it repeats', () => {
    const folded = foldCancelled([user('u1', 'fix it'), assistant('a1', 'on it'), cancelled('cx1', 'fix it')]);
    expect(folded.items.map((item) => item.id)).toEqual(['u1', 'a1']);
    expect(folded.byPrompt.get('u1')).toBe('cx1');
  });
  it('pairs with the nearest earlier prompt when the same text was sent twice', () => {
    const folded = foldCancelled([user('u1', 'go'), user('u2', 'go'), cancelled('cx1', 'go')]);
    expect(folded.byPrompt.get('u2')).toBe('cx1');
    expect(folded.byPrompt.has('u1')).toBe(false);
  });
  it('keeps a cancelled record that has no matching prompt', () => {
    const folded = foldCancelled([user('u1', 'a'), cancelled('cx1', 'b')]);
    expect(folded.items.map((item) => item.id)).toEqual(['u1', 'cx1']);
    expect(folded.byPrompt.size).toBe(0);
  });
});
