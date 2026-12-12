import { describe, expect, it } from 'vitest';
import { sharedInstance } from './sharedInstance';

describe('sharedInstance', () => {
  it('builds the instance once and hands the same one to every caller', () => {
    let built = 0;
    const make = () => ({ id: ++built });
    const first = sharedInstance('test-once', make);
    const second = sharedInstance('test-once', make);
    expect(second).toBe(first);
    expect(built).toBe(1);
  });

  it('keeps different keys apart', () => {
    expect(sharedInstance('test-a', () => ({}))).not.toBe(sharedInstance('test-b', () => ({})));
  });
});
