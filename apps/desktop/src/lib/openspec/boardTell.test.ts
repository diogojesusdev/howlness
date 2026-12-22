import { describe, expect, it, vi } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { tellChanges } from './boardTell';

const master = async (change: string) => ({ id: `cm-${change}` } as SessionSummary);

describe('telling several changes from All changes', () => {
  it('gives every Change Master the same message', async () => {
    const message = vi.fn(async () => undefined);
    const result = await tellChanges(['a', 'b'], 'Use the new API', { master, message });
    expect(message.mock.calls).toEqual([['cm-a', 'Use the new API'], ['cm-b', 'Use the new API']]);
    expect(result.told.map((item) => item.id)).toEqual(['cm-a', 'cm-b']);
    expect(result.failed).toEqual([]);
  });

  it('goes on past a change it could not tell, and says which and why', async () => {
    const message = vi.fn(async (id: string) => { if (id === 'cm-a') throw new Error('no model'); });
    const result = await tellChanges(['a', 'b'], 'hi', { master, message });
    expect(result.told.map((item) => item.id)).toEqual(['cm-b']);
    expect(result.failed).toEqual([{ change: 'a', reason: 'no model' }]);
  });
});
