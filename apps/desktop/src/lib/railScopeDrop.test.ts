import { describe, expect, it } from 'vitest';
import { scopeDrop } from './railScopeDrop';

// Global order: a, VP (group of x, y, z), b. The members sit anywhere in the global list; the rail draws them under VP.
const scopes = [
  { id: 'a' },
  { id: 'x', group: 'VP' },
  { id: 'VP', members: ['x', 'y', 'z'] },
  { id: 'y', group: 'VP' },
  { id: 'b' },
  { id: 'z', group: 'VP' },
];
const rows = ['a', 'VP', 'x', 'y', 'z', 'b'];

describe('a repo in a group', () => {
  it('moves before or after a sibling through the group members', () => {
    expect(scopeDrop(scopes, 'z', { id: 'x', side: 'before' }, rows)).toEqual({
      line: { id: 'x', side: 'before' }, group: 'VP', ids: ['z', 'x', 'y'], unchanged: false,
    });
    expect(scopeDrop(scopes, 'x', { id: 'z', side: 'after' }, rows)).toMatchObject({ group: 'VP', ids: ['y', 'z', 'x'] });
  });

  it('is unchanged when dropped where it was', () => {
    expect(scopeDrop(scopes, 'y', { id: 'x', side: 'after' }, rows)).toMatchObject({ group: 'VP', unchanged: true });
    expect(scopeDrop(scopes, 'y', { id: 'z', side: 'before' }, rows)).toMatchObject({ unchanged: true });
  });

  it('cannot be dropped outside its group, and shows no line there', () => {
    expect(scopeDrop(scopes, 'x', { id: 'a', side: 'after' }, rows)).toBeNull();
    expect(scopeDrop(scopes, 'x', { id: 'VP', side: 'before' }, rows)).toBeNull();
    expect(scopeDrop(scopes, 'x', { id: 'b', side: 'before' }, rows)).toBeNull();
  });

  it('is not dropped on itself', () => {
    expect(scopeDrop(scopes, 'x', { id: 'x', side: 'before' }, rows)).toBeNull();
  });
});

describe('a top-level workspace or group', () => {
  it('reorders the top-level rows', () => {
    const drop = scopeDrop(scopes, 'b', { id: 'a', side: 'before' }, rows);
    expect(drop).toMatchObject({ group: null, line: { id: 'a', side: 'before' }, unchanged: false });
    expect(drop?.ids.indexOf('b')).toBeLessThan(drop?.ids.indexOf('a') ?? -1);
  });

  it('counts a drop on a repo of a group as a drop on the group block', () => {
    const above = scopeDrop(scopes, 'b', { id: 'y', side: 'before' }, rows);
    expect(above?.line).toEqual({ id: 'VP', side: 'before' });
    expect(above?.ids.indexOf('b')).toBe(above!.ids.indexOf('VP') - 1);

    const below = scopeDrop(scopes, 'a', { id: 'x', side: 'after' }, rows);
    expect(below?.line).toEqual({ id: 'z', side: 'after' });
    expect(below?.ids.indexOf('a')).toBe(below!.ids.indexOf('VP') + 1);
  });

  it('draws the line under the last shown repo when the group is only partly shown', () => {
    expect(scopeDrop(scopes, 'b', { id: 'VP', side: 'after' }, ['a', 'VP', 'x', 'y', 'b'])?.line).toEqual({ id: 'y', side: 'after' });
    expect(scopeDrop(scopes, 'b', { id: 'VP', side: 'after' }, ['a', 'VP', 'b'])?.line).toEqual({ id: 'VP', side: 'after' });
  });

  it('moves a group with its repos and never drops it inside itself', () => {
    expect(scopeDrop(scopes, 'VP', { id: 'a', side: 'before' }, rows)).toMatchObject({ group: null, unchanged: false });
    expect(scopeDrop(scopes, 'VP', { id: 'y', side: 'after' }, rows)).toBeNull();
  });
});
