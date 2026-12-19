import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary, TimelineItem } from '@howlness/protocol';
import { childReport, CoordinatorReports } from '../src/coordination.js';

const NOW = '2026-12-12T00:00:00.000Z';
const summary = (over: Partial<SessionSummary> = {}): SessionSummary => ({
  id: 's1', scopeId: 'scope', title: 'Session', kind: 'work', state: 'idle', createdAt: NOW, updatedAt: NOW, cwd: '/x', costUsd: 0, tokens: 0, ...over,
});

type Rec = { id: string; scopeId: string; kind: SessionSummary['kind']; launchedBy?: string | null; archivedAt?: string | null };

function setup(opts: { watchers?: Record<string, string[]> } = {}) {
  const records = new Map<string, Rec>([
    ['orch', { id: 'orch', scopeId: 'scope', kind: 'workspace-master' }],
    ['master', { id: 'master', scopeId: 'scope', kind: 'workspace-master' }],
    ['child', { id: 'child', scopeId: 'scope', kind: 'work', launchedBy: 'orch' }],
    ['watched', { id: 'watched', scopeId: 'scope', kind: 'work' }],
  ]);
  const sent: Array<{ to: string; text: string }> = [];
  const reports = new CoordinatorReports({
    record: (id) => records.get(id) ?? null,
    summary: (id) => (records.has(id) ? summary({ id, title: `T ${id}` }) : null),
    items: () => [] as TimelineItem[],
    send: async (to, text) => { sent.push({ to, text }); },
    delayMs: 5,
    failureWatchers: (id) => opts.watchers?.[id] ?? [],
    failureExtra: (_id, lead, reason) => `OPTIONS for ${lead} after ${reason}`,
  });
  return { reports, sent };
}

describe('failure reports', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const flush = () => vi.advanceTimersByTimeAsync(50);

  it('tells the launching lead about a failure, with the error and the options', async () => {
    const { reports, sent } = setup();
    reports.ended({ sessionId: 'child', runId: 'first', reason: 'error', error: 'ECONNRESET after 3 retries' });
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('orch');
    expect(sent[0]!.text).toContain('failed: ECONNRESET after 3 retries');
    expect(sent[0]!.text).toContain('OPTIONS for orch after error');
  });

  it('reports one failure once, however often it is signalled, and the next failure again', async () => {
    const { reports, sent } = setup();
    const first = { sessionId: 'child', runId: 'first', reason: 'error', error: 'boom' } as const;
    reports.ended(first);
    reports.ended(first);
    await flush();
    expect(sent).toHaveLength(1);
    reports.ended({ ...first, runId: 'second' });
    await flush();
    expect(sent).toHaveLength(2);
  });

  it('also tells a lead that watches a session it did not launch, once even with a one-off ask', async () => {
    const { reports, sent } = setup({ watchers: { watched: ['master'] } });
    reports.asked('watched', 'master');
    const end = { sessionId: 'watched', runId: 'first', reason: 'error', error: 'boom' } as const;
    reports.ended(end);
    await flush();
    expect(sent.map((item) => item.to)).toEqual(['master']);
    reports.ended(end);
    await flush();
    expect(sent).toHaveLength(1);
  });

  it('keeps a watcher for failures only: a finished turn is not reported to it', async () => {
    const { reports, sent } = setup({ watchers: { watched: ['master'] } });
    reports.ended({ sessionId: 'watched', runId: 'first', reason: 'done' });
    await flush();
    expect(sent).toEqual([]);
  });

  it('does not tell a lead about a turn the user stopped as a failure', async () => {
    const { reports, sent } = setup({ watchers: { child: ['master'] } });
    reports.ended({ sessionId: 'child', runId: 'first', reason: 'aborted' });
    await flush();
    expect(sent.every((item) => !item.text.includes('OPTIONS'))).toBe(true);
    expect(sent.every((item) => item.to === 'orch')).toBe(true);
  });

  it('surfaces a failed reminder without using up the next result subscription', async () => {
    const { reports, sent } = setup();
    reports.asked('child', 'master');
    const reminder = { sessionId: 'child', runId: 'reminder', reason: 'error', quiet: true, error: 'boom' } as const;
    reports.ended(reminder);
    reports.ended(reminder);
    await flush();
    expect(sent.map(({ to }) => to)).toEqual(['orch', 'master']);
    expect(reports.isAsked('child', 'master')).toBe(true);
  });

  it('tells the launching lead and the watchers that a session was interrupted at boot, once', async () => {
    const { reports, sent } = setup({ watchers: { child: ['master'] } });
    reports.interrupted('child');
    reports.interrupted('child');
    await flush();
    expect(sent.map((item) => item.to).sort()).toEqual(['master', 'orch']);
    expect(sent[0]!.text).toContain('was interrupted');
    expect(sent[0]!.text).toContain('OPTIONS for');
    expect(sent[0]!.text).toContain('after interrupted');
  });

  it('does not report an interrupted session nobody leads', async () => {
    const { reports, sent } = setup();
    reports.interrupted('watched');
    await flush();
    expect(sent).toEqual([]);
  });

  it('words the interruption as the app stopping, not the user', () => {
    const text = childReport({ child: summary({ title: 'Fix', id: 'c' }), reason: 'interrupted', last: '' });
    expect(text).toContain('was interrupted: the app stopped while it was working');
  });
});
