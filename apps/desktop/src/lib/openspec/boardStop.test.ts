import { describe, expect, it, vi } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { stopQuestion, stopSessions, stoppable } from './boardStop';

const session = (id: string, over: Partial<SessionSummary> = {}): SessionSummary => ({ id, state: 'running', ...over } as SessionSummary);

describe('stopping from All changes', () => {
  it('stops what runs, a parent before its sub-agents, and leaves a session that waits for the user', () => {
    const live = [session('child', { parentId: 'lead' }), session('lead'), session('asks', { hasQuestions: true }), session('needs', { state: 'needs' })];
    expect(stoppable({ live }).map((item) => item.id)).toEqual(['lead', 'child']);
  });

  it('says how many sessions and changes a Stop all ends', () => {
    expect(stopQuestion([{ live: [session('a')] }])).toBe('Stop 1 session in 1 change?');
    expect(stopQuestion([{ live: [session('a'), session('b')] }, { live: [session('c')] }, { live: [] }])).toBe('Stop 3 sessions in 2 changes?');
  });

  it('stops the others when one fails, and says why', async () => {
    const abort = vi.fn(async (id: string) => { if (id === 'a') throw new Error('gone'); });
    expect(await stopSessions([session('a'), session('b')], abort)).toEqual(['gone']);
    expect(abort).toHaveBeenCalledTimes(2);
  });
});
