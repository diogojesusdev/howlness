import { describe, expect, it } from 'vitest';
import { visibleBack, withBack } from './sessionBack';

const a = { id: 'session-a', scopeId: 'scope-a' };
const b = { id: 'session-b', scopeId: 'scope-b' };

describe('session back record', () => {
  it('records where a session-card click came from, across scopes', () => {
    expect(withBack(null, a, b)).toEqual({ id: 'session-a', scopeId: 'scope-a', to: 'session-b' });
  });

  it('treats clicking the card of the open session as a no-op', () => {
    const back = withBack(null, a, b);
    expect(withBack(back, b, b)).toEqual(back);
    expect(withBack(null, a, a)).toBeNull();
  });

  it('shows the back target only on the session the click opened', () => {
    const back = withBack(null, a, b);
    expect(visibleBack(back, b)).toEqual(back);
    expect(visibleBack(back, a)).toBeNull();
    expect(visibleBack(back, null)).toBeNull();
    expect(visibleBack(null, b)).toBeNull();
  });
});
