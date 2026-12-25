import { describe, expect, it } from 'vitest';
import { railSharedSessions, sharedProviderLabel, sharedWorking, type SharedSessionInfo } from './sharedSessions';

const session = (id: string, updatedAt: string, extra: Partial<SharedSessionInfo> = {}): SharedSessionInfo => ({
  id,
  title: id,
  backend: 'openrouter',
  state: 'idle',
  updatedAt,
  archivedAt: null,
  ...extra,
});

describe('railSharedSessions', () => {
  it('leaves out archived sessions and puts the newest change first', () => {
    const rows = [
      session('older', '2026-12-25T09:00:00.000Z'),
      session('archived', '2026-12-25T12:00:00.000Z', { archivedAt: '2026-12-25T12:30:00.000Z' }),
      session('newer', '2026-12-25T11:00:00.000Z'),
    ];
    expect(railSharedSessions(rows).map((row) => row.id)).toEqual(['newer', 'older']);
  });

  it('keeps the sessions when none is archived', () => {
    const rows = [session('a', '2026-12-25T10:00:00.000Z'), session('b', '2026-12-25T10:00:01.000Z')];
    expect(railSharedSessions(rows).map((row) => row.id)).toEqual(['b', 'a']);
  });
});

describe('sharedProviderLabel', () => {
  it('names DeepSeek only when the session uses it', () => {
    expect(sharedProviderLabel('deepseek')).toBe('DeepSeek');
    expect(sharedProviderLabel('openrouter')).toBe('OpenRouter');
    expect(sharedProviderLabel(undefined)).toBe('OpenRouter');
  });
});

describe('sharedWorking', () => {
  it('is true while the turn runs or waits for this PC', () => {
    expect(sharedWorking({ state: 'running' })).toBe(true);
    expect(sharedWorking({ state: 'needs' })).toBe(true);
    expect(sharedWorking({ state: 'idle' })).toBe(false);
    expect(sharedWorking({ state: 'error' })).toBe(false);
    expect(sharedWorking(null)).toBe(false);
  });
});
