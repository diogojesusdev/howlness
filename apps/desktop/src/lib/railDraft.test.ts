import { describe, expect, it } from 'vitest';
import { draftPlace, type DraftState } from './railDraft';

const none: DraftState = { draft: null, draftChange: null, stageDraft: null };
const groups = ['sprint-1', 'sprint-2', 'Other'];

describe('draftPlace', () => {
  it('has no row while nothing is being composed, or when the draft is in another workspace', () => {
    expect(draftPlace(none, 'a', groups)).toBeNull();
    expect(draftPlace({ ...none, draft: { scopeId: 'b' } }, 'a', groups)).toBeNull();
  });

  it('puts a plain draft at the top of its workspace', () => {
    expect(draftPlace({ ...none, draft: { scopeId: 'a' } }, 'a', groups)).toEqual({ group: null });
  });

  it('puts a plain draft in the group a session with no change lands in, when there is one', () => {
    expect(draftPlace({ ...none, draft: { scopeId: 'a' } }, 'a', groups, 'Other')).toEqual({ group: 'Other' });
    expect(draftPlace({ ...none, draft: { scopeId: 'a' } }, 'a', ['sprint-1'], 'Other')).toEqual({ group: null });
    // A draft opened from a change still goes to that change, whatever the untagged group is called.
    const state = { ...none, draft: { scopeId: 'a' }, draftChange: { change: 'sprint-2' } };
    expect(draftPlace(state, 'a', groups, 'Other')).toEqual({ group: 'sprint-2' });
  });

  it('puts a draft opened from a change in that change\'s group', () => {
    const state = { ...none, draft: { scopeId: 'a' }, draftChange: { change: 'sprint-2' } };
    expect(draftPlace(state, 'a', groups)).toEqual({ group: 'sprint-2' });
  });

  it('puts a stage draft in the group of its change', () => {
    const state = { ...none, draft: { scopeId: 'a' }, stageDraft: { scopeId: 'a', change: 'sprint-1' } };
    expect(draftPlace(state, 'a', groups)).toEqual({ group: 'sprint-1' });
  });

  it('falls back to the top when the change has no group in the rail', () => {
    const state = { ...none, draft: { scopeId: 'a' }, draftChange: { change: 'gone' } };
    expect(draftPlace(state, 'a', groups)).toEqual({ group: null });
  });

  it('is gone once the draft is promoted or discarded', () => {
    const open = { ...none, draft: { scopeId: 'a' }, draftChange: { change: 'sprint-1' } };
    expect(draftPlace(open, 'a', groups)).not.toBeNull();
    expect(draftPlace({ ...open, draft: null, draftChange: null }, 'a', groups)).toBeNull();
  });
});
