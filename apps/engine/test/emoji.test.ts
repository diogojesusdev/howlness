import { describe, expect, it } from 'vitest';
import { defaultEmoji, firstEmoji } from '../src/emoji.js';

/**
 * Every session is shown with one emoji before its name. It starts from the
 * session's preset or kind, and the agent replaces it with one that fits the
 * work; whatever it sends is reduced to a single emoji or refused.
 */
describe('session emoji', () => {
  it('starts from the preset, then from the kind', () => {
    expect(defaultEmoji('work', 'developer')).toBe('🛠️');
    expect(defaultEmoji('work', 'code-reviewer')).toBe('🔍');
    expect(defaultEmoji('work', 'a-user-agent')).toBe('💬');
    expect(defaultEmoji('workspace-master')).toBe('🧭');
    expect(defaultEmoji('temporary', null)).toBe('🏃');
    // A run session says more about its kind than about the preset it borrows.
    expect(defaultEmoji('temporary', 'default')).toBe('🏃');
    expect(defaultEmoji('review')).toBe('🔍');
  });

  it('takes the first emoji the model sent', () => {
    expect(firstEmoji('🐛')).toBe('🐛');
    expect(firstEmoji('  🧪 tests')).toBe('🧪');
    expect(firstEmoji('👨‍👩‍👧 a family')).toBe('👨‍👩‍👧');
    expect(firstEmoji('👍🏽 nice')).toBe('👍🏽');
  });

  it('refuses anything that is not an emoji', () => {
    expect(firstEmoji('')).toBeNull();
    expect(firstEmoji('   ')).toBeNull();
    expect(firstEmoji('bug')).toBeNull();
    expect(firstEmoji('b')).toBeNull();
    expect(firstEmoji('57')).toBeNull();
    expect(firstEmoji(':rocket:')).toBeNull();
    expect(firstEmoji(null)).toBeNull();
    expect(firstEmoji(undefined)).toBeNull();
  });
});
