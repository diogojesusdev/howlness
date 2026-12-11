import { describe, expect, it } from 'vitest';
import { ChatCache } from './chatCache';

describe('ChatCache', () => {
  it('keeps what was put in', () => {
    const cache = new ChatCache<number>(4);
    cache.set('a', 1);
    expect(cache.get('a')).toBe(1);
    expect(cache.get('b')).toBeUndefined();
  });

  it('drops the least recently read conversation when it is full', () => {
    const cache = new ChatCache<number>(2);
    cache.set('a', 1);
    cache.set('b', 2);
    expect(cache.get('a')).toBe(1); // reading a makes it the newest
    cache.set('c', 3);
    expect(cache.size).toBe(2);
    expect(cache.has('b')).toBe(false);
    expect(cache.get('a')).toBe(1);
    expect(cache.get('c')).toBe(3);
  });

  it('replacing a conversation does not grow the cache', () => {
    const cache = new ChatCache<number>(2);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('a', 10);
    expect(cache.size).toBe(2);
    expect(cache.get('a')).toBe(10);
  });

  it('forgets a deleted conversation', () => {
    const cache = new ChatCache<number>(2);
    cache.set('a', 1);
    cache.delete('a');
    expect(cache.has('a')).toBe(false);
  });

  it('never allows a zero-sized cache', () => {
    const cache = new ChatCache<number>(0);
    cache.set('a', 1);
    expect(cache.get('a')).toBe(1);
  });
});
