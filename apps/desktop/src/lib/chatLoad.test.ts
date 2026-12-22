import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { askedMeanwhile, chatLoadState } from './chatLoad';

describe('chatLoadState', () => {
  it('waits for a session whose conversation has not arrived', () => {
    expect(chatLoadState('a', false, null)).toBe('loading');
    expect(chatLoadState('a', false, 'other')).toBe('loading');
  });

  it('says a failed read instead of waiting for ever', () => {
    expect(chatLoadState('a', false, 'a')).toBe('failed');
  });

  it('keeps a conversation on screen, and has nothing to wait for without a session', () => {
    expect(chatLoadState('a', true, 'a')).toBe('ready');
    expect(chatLoadState(null, false, null)).toBe('ready');
  });
});

describe('askedMeanwhile', () => {
  it('is what arrived while the read was out, not what was already there', () => {
    expect(askedMeanwhile([{ id: 'a' }], [{ id: 'a' }, { id: 'b' }])).toEqual([{ id: 'b' }]);
    expect(askedMeanwhile([{ id: 'a' }], [])).toEqual([]);
  });

  it('is kept by the chat refresh for every card a turn waits on', () => {
    const store = readFileSync(new URL('./store.svelte.ts', import.meta.url), 'utf8');
    for (const list of ['questions', 'secrets', 'approvals']) expect(store).toContain(`askedMeanwhile(${list === 'questions' ? 'askedBefore' : `${list}Before`}, this.${list})`);
  });
});
