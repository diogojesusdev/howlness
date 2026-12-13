import { describe, expect, it } from 'vitest';
import { keepPending, pendingClientId, optimisticRowId } from './pendingRows';

type Row = { id: string; clientId?: string | null; text: string };

describe('optimistic prompt rows', () => {
  it('names the row a pending prompt is drawn under and reads it back', () => {
    expect(optimisticRowId('abc')).toBe('opt_abc');
    expect(pendingClientId({ id: 'opt_abc' })).toBe('abc');
    expect(pendingClientId({ id: 'u_12' })).toBeNull();
  });

  it('keeps a prompt the payload has not confirmed yet, at the end where it was drawn', () => {
    const payload: Row[] = [{ id: 'u_1', text: 'older' }, { id: 'm_2', text: 'reply' }];
    const drawn: Row[] = [{ id: 'opt_c1', clientId: 'c1', text: 'just sent' }];
    expect(keepPending(payload, drawn).map((row) => row.id)).toEqual(['u_1', 'm_2', 'opt_c1']);
  });

  it('drops the drawn row once the payload carries it, by id or by clientId', () => {
    const drawn: Row[] = [{ id: 'opt_c1', clientId: 'c1', text: 'just sent' }];
    expect(keepPending([{ id: 'opt_c1', text: 'just sent' }], drawn)).toEqual([{ id: 'opt_c1', text: 'just sent' }]);
    expect(keepPending([{ id: 'u_9', clientId: 'c1', text: 'just sent' }], drawn).map((row) => row.id)).toEqual(['u_9']);
  });

  it('returns the payload unchanged when nothing is pending', () => {
    const payload: Row[] = [{ id: 'u_1', text: 'older' }];
    expect(keepPending(payload, [])).toEqual(payload);
  });
});
