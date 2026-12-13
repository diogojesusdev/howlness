import { describe, expect, it } from 'vitest';
import { pairRenames } from '../../src/features/openspec/rename.js';

describe('pairRenames', () => {
  it('pairs the one change that vanished with the one that appeared since the last look', () => {
    expect(pairRenames(['desk-201-show-who-booked'], ['desk-201'], true)).toEqual([{ from: 'desk-201-show-who-booked', to: 'desk-201' }]);
    expect(pairRenames(['old-name'], ['new-name'], true)).toEqual([{ from: 'old-name', to: 'new-name' }]);
  });

  it('needs related names when it cannot tell what is new', () => {
    expect(pairRenames(['old-name'], ['new-name'])).toEqual([]);
    expect(pairRenames(['desk-201-long'], ['desk-201', 'other'])).toEqual([{ from: 'desk-201-long', to: 'desk-201' }]);
  });

  it('pairs several only where one name extends the other', () => {
    expect(pairRenames(['desk-201-long', 'login-bug'], ['desk-201', 'other'])).toEqual([{ from: 'desk-201-long', to: 'desk-201' }]);
    expect(pairRenames(['aa-one', 'bb-two'], ['cc-three', 'dd-four'])).toEqual([]);
    // Two vanished changes that both match one new name are a guess, not a rename.
    expect(pairRenames(['desk-201-a', 'desk-201-b'], ['desk-201', 'zzz'])).toEqual([]);
  });

  it('pairs nothing when a side is empty', () => {
    expect(pairRenames([], ['a'])).toEqual([]);
    expect(pairRenames(['a'], [])).toEqual([]);
  });
});
