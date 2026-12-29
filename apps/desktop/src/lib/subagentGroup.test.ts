import { describe, expect, it } from 'vitest';
import type { SessionSummary, SubagentInfo } from '@howlness/protocol';
import { liveSubagents, SUBAGENT_GROUP_LABEL, subagentLine, subagentRows, subagentToneClass } from './subagentGroup';

const info = (overrides: Partial<SubagentInfo> = {}): SubagentInfo => ({
  childId: 'child-1',
  parentId: 'parent',
  name: 'explorer-run',
  task: 'Explore the repo and report what the settings page does',
  state: 'running',
  startedAt: '2026-12-17T10:00:00.000Z',
  tokens: 0,
  toolCalls: 0,
  ...overrides,
});

const child = (overrides: Partial<SessionSummary> = {}): SessionSummary => ({
  id: 'child-1',
  scopeId: 'scope',
  title: 'explorer-run · Explore the repo',
  kind: 'work',
  state: 'running',
  createdAt: '2026-12-17T10:00:00.000Z',
  updatedAt: '2026-12-17T10:01:00.000Z',
  archivedAt: null,
  emoji: '🗺️',
  model: null,
  backend: 'openrouter',
  thinking: 'high',
  mode: 'normal',
  presetId: 'explorer',
  costUsd: 0,
  tokens: 0,
  parentId: 'parent',
  launchedBy: null,
  subagentsRunning: 0,
  queued: 0,
  pendingConfig: [],
  skills: [],
  contextOptions: [],
  ...overrides,
} as unknown as SessionSummary);

describe('the header sub-agent group', () => {
  it('draws nothing for a session that never spawned one', () => {
    expect(subagentRows([], [])).toEqual([]);
    expect(subagentRows([], [child()])).toEqual([]);
  });

  it('lists a working sub-agent first, with the rail mark, its emoji and one line of what it does', () => {
    const [row] = subagentRows([info()], [child()]);
    expect(row).toMatchObject({ name: 'explorer-run', emoji: '🗺️', live: true, mark: 'running' });
    expect(row?.badge.text).toBe('running');
    expect(row?.line).toBe('running · Explore the repo and report what the settings page does');
    expect(subagentToneClass(row!.badge.tone)).toBe('green');
  });

  it('puts the live ones before the finished ones, and the newest finished one first', () => {
    const rows = subagentRows([
      info({ childId: 'old', name: 'old', state: 'done', outcome: 'complete', endedAt: '2026-12-17T09:00:00.000Z', startedAt: '2026-12-17T08:00:00.000Z' }),
      info({ childId: 'live', name: 'live', state: 'running', startedAt: '2026-12-17T10:00:00.000Z' }),
      info({ childId: 'new', name: 'new', state: 'done', outcome: 'partial', endedAt: '2026-12-17T11:00:00.000Z', startedAt: '2026-12-17T10:30:00.000Z' }),
    ], [child({ id: 'live', state: 'running', emoji: '🗺️' })]);
    expect(rows.map((row) => row.name)).toEqual(['live', 'new', 'old']);
    expect(liveSubagents(rows).map((row) => row.name)).toEqual(['live']);
  });

  it('reads a sub-agent the app stopped as interrupted, not as the running it was left with', () => {
    // The child session came back interrupted from the previous process; the meta still says running.
    const [row] = subagentRows([info()], [child({ state: 'interrupted' })]);
    expect(row?.badge.text).toBe('interrupted');
    expect(row?.badge.title).toContain('never finished');
    expect(row?.live).toBe(false);
    expect(row?.mark).toBe('failed');
    expect(subagentToneClass(row!.badge.tone)).toBe('amber');
  });

  it('keeps a sub-agent the app no longer has, as interrupted, instead of dropping the row', () => {
    const [row] = subagentRows([info()], []);
    expect(row?.child).toBeNull();
    expect(row?.name).toBe('explorer-run');
    expect(row?.badge.text).toBe('interrupted');
    // Nothing to scroll to: the caller opens its session, or says it is gone.
    expect(row?.live).toBe(false);
  });

  it('reads an ended sub-agent as working again while a follow-up message runs in its session', () => {
    const [row] = subagentRows([info({ state: 'done', outcome: 'complete', endedAt: '2026-12-17T11:00:00.000Z' })], [child({ state: 'running' })]);
    expect(row?.live).toBe(true);
    expect(row?.badge.text).toBe('running');
  });

  it('marks a sub-agent that waits for the user as needs, so it is never buried under a finished one', () => {
    const rows = subagentRows([info({ state: 'done', outcome: 'complete', endedAt: '2026-12-17T11:00:00.000Z' })], [child({ state: 'needs', hasQuestions: true })]);
    const [row] = rows;
    // The meta says done, the child says it waits: the child is the truth and the row jumps to the front.
    expect(row?.mark).toBe('needs');
    expect(row?.live).toBe(true);
  });

  it('keeps the line short and the label shared', () => {
    const long = 'x'.repeat(200);
    const line = subagentLine({ text: 'running', tone: 'info', edge: 'running', title: '' }, { task: long }, true);
    expect(line.length).toBeLessThan(80);
    expect(line.endsWith('…')).toBe(true);
    expect(SUBAGENT_GROUP_LABEL).toBe('Sub-agents from this session');
  });
});
