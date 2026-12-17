import { describe, expect, it } from 'vitest';
import { drawnAttachments, keepPending, leftQueue, pendingClientId, optimisticRowId, queueRowFor, userRowAttachments } from './pendingRows';

type Row = { id: string; clientId?: string | null; text: string };

const png = { id: 'a1', name: 'tiny.png', kind: 'image' as const, mime: 'image/png', size: 1220 };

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

  it('keeps the files drawn with a prompt on the engine row that confirms it', () => {
    expect(drawnAttachments({ id: 'opt_c1', attachments: [png] })).toEqual([png]);
  });

  it('finds the queue row for a prompt: the pending one, or the engine row carrying the same clientId', () => {
    const queue: Row[] = [{ id: 'qm_1', clientId: 'c1', text: 'queued' }, { id: 'opt_c2', clientId: 'c2', text: 'just sent' }];
    expect(queueRowFor(queue, 'c1')?.id).toBe('qm_1');
    expect(queueRowFor(queue, 'c2')?.id).toBe('opt_c2');
    expect(queueRowFor(queue, 'c3')).toBeUndefined();
  });

  it('keeps the files of the queued prompts a queue event no longer holds, and only those', () => {
    type Queued = { id: string; clientId?: string | null; text: string; attachments?: typeof png[] };
    const previous: Queued[] = [
      { id: 'qm_1', clientId: 'c1', text: 'starting', attachments: [png] },
      { id: 'qm_2', clientId: 'c2', text: 'still waiting' },
      { id: 'qm_3', text: 'no clientId', attachments: [png] },
    ];
    const incoming: Queued[] = [{ id: 'qm_2', clientId: 'c2', text: 'still waiting' }];
    const left = leftQueue(previous, incoming);
    expect([...left.keys()]).toEqual(['c1']);
    expect(left.get('c1')).toEqual([png]);
  });

  it('adds nothing for a row drawn without files, or for no drawn row at all', () => {
    expect(drawnAttachments({ id: 'opt_c1', attachments: [] })).toBeUndefined();
    expect(drawnAttachments({ id: 'opt_c1' })).toBeUndefined();
    expect(drawnAttachments(undefined)).toBeUndefined();
  });

  it('takes the files the engine published with the row, so a row from another window or after a reload is whole', () => {
    expect(userRowAttachments([png], undefined)).toEqual([png]);
    // The page's copy is only the fallback for an engine that publishes none.
    expect(userRowAttachments([], [png])).toEqual([png]);
    expect(userRowAttachments(undefined, [png])).toEqual([png]);
    expect(userRowAttachments(undefined, undefined)).toBeUndefined();
  });

  it('does not hand out the engine row\'s own list to be mutated by the store', () => {
    const published = [png];
    expect(userRowAttachments(published, undefined)).not.toBe(published);
  });
});
