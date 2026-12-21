import { describe, expect, it } from 'vitest';
import { chatLoadState } from './chatLoad';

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
