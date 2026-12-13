import { describe, expect, it } from 'vitest';
import { changeOf } from './changeOf';

describe('changeOf', () => {
  const apply = { id: 'apply', parentId: null, openspec: { change: 'add-x', stage: 'Apply' } };
  const dev = { id: 'dev', parentId: 'apply', openspec: null };
  const deeper = { id: 'deeper', parentId: 'dev', openspec: null };
  const loose = { id: 'loose', parentId: null, openspec: null };
  const all = [apply, dev, deeper, loose];

  it('gives a sub-agent the change of the session that spawned it, however deep', () => {
    expect(changeOf(apply, all)).toBe('add-x');
    expect(changeOf(dev, all)).toBe('add-x');
    expect(changeOf(deeper, all)).toBe('add-x');
    expect(changeOf(loose, all)).toBeNull();
    expect(changeOf({ id: 'orphan', parentId: 'gone', openspec: null }, all)).toBeNull();
  });
});
