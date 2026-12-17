import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { inlineSessionRef } from './inlineSessionRef';

const session = (overrides: Partial<SessionSummary> = {}): SessionSummary => ({
  id: 's1',
  scopeId: 'scope',
  title: 'Sub-agent visibility',
  kind: 'work',
  state: 'running',
  createdAt: '2026-12-17T10:00:00.000Z',
  updatedAt: '2026-12-17T10:01:00.000Z',
  archivedAt: null,
  model: null,
  backend: 'openrouter',
  thinking: 'high',
  mode: 'normal',
  presetId: 'default',
  costUsd: 0,
  tokens: 0,
  parentId: null,
  launchedBy: null,
  subagentsRunning: 0,
  queued: 0,
  pendingConfig: [],
  skills: [],
  contextOptions: [],
  ...overrides,
} as unknown as SessionSummary);

describe('session references in a reply', () => {
  it('draws a chip for a session the app still has', () => {
    expect(inlineSessionRef('s1', [session()])).toEqual({ kind: 'chip', session: session() });
    expect(inlineSessionRef('  s1  ', [session()])).toMatchObject({ kind: 'chip' });
  });

  it('leaves plain text for a session that no longer exists', () => {
    expect(inlineSessionRef('gone', [session()])).toEqual({ kind: 'text', reason: 'missing' });
    expect(inlineSessionRef('', [session()])).toEqual({ kind: 'text', reason: 'missing' });
    expect(inlineSessionRef(null, [session()])).toEqual({ kind: 'text', reason: 'missing' });
  });

  it('leaves plain text for an archived session', () => {
    expect(inlineSessionRef('s1', [session({ archivedAt: '2026-12-17T11:00:00.000Z' })])).toEqual({ kind: 'text', reason: 'archived' });
  });

  it('draws nothing at all before the session list has loaded', () => {
    expect(inlineSessionRef('s1', [])).toEqual({ kind: 'text', reason: 'missing' });
  });
});
