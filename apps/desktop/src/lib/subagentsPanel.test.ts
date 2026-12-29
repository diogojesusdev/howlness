import { readFileSync } from 'node:fs';
import type { SessionSummary, SubagentInfo, TimelineItem } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { pendingAsks } from './agentLanes';
import { agentEntries, agentKey, laneKey, legacyKey } from './subagentsPanel';

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const at = (minute: number) => new Date(Date.UTC(2026, 11, 27, 10, minute)).toISOString();
let n = 0;
const base = () => ({ id: `i${(n += 1)}`, at: at(0) });

const info = (childId: string, overrides: Partial<SubagentInfo> = {}): SubagentInfo => ({
  childId, parentId: 'p', name: childId, task: `look at\n${childId}`, state: 'done', startedAt: at(0), tokens: 0, toolCalls: 0, ...overrides,
});
const session = (id: string, state: string): SessionSummary => ({ id, scopeId: 's', title: id, kind: 'subagent', state, createdAt: at(0), parentId: 'p' }) as unknown as SessionSummary;
const builtIn = (resultText?: string): TimelineItem =>
  ({ kind: 'tool', ...base(), callId: 'c', name: 'task', title: 'task', args: { agent_type: 'explore', description: 'Can a refund repeat?', prompt: 'Look at refunds.' }, ok: resultText === undefined ? undefined : true, resultText });
const question = (id: string, batchId: string | undefined, batchIndex: number, extra: object = {}): TimelineItem =>
  ({ kind: 'question', ...base(), question: { id, question: id, options: [], batchId, batchIndex, ...extra } } as unknown as TimelineItem);

describe('the Sub-agents tab list', () => {
  it('lists what works first, oldest first, then what ended, newest first, with what a sub-agent does now', () => {
    const entries = agentEntries({
      infos: [info('late', { state: 'running', startedAt: at(5) }), info('early', { state: 'running', startedAt: at(1) }), info('old', { endedAt: at(2) }), info('newer', { endedAt: at(9), text: 'Found\n\nit.' })],
      sessions: [session('late', 'running'), session('early', 'running')],
      timeline: [],
      activity: { early: 'Read a.ts' },
      turnLive: false,
    });
    expect(entries.map((entry) => entry.key)).toEqual(['agent:early', 'agent:late', 'agent:newer', 'agent:old']);
    expect(entries.map((entry) => entry.line)).toEqual(['Read a.ts', 'look at late', 'Found it.', 'look at old']);
    expect(entries.map((entry) => entry.live)).toEqual([true, true, false, false]);
  });

  it('says a sub-agent waits for the user while it asks something', () => {
    const [entry] = agentEntries({ infos: [info('a', { state: 'running' })], sessions: [session('a', 'needs')], timeline: [], turnLive: true });
    expect(entry).toMatchObject({ live: true, needs: true, word: 'needs you', tone: 'warn' });
  });

  it('keeps an older built-in Copilot call as a read-only entry with its prompt and report, and no session', () => {
    const [entry] = agentEntries({ infos: [], sessions: [], timeline: [builtIn('No, it cannot.')], turnLive: false });
    expect(entry).toMatchObject({ name: 'Can a refund repeat?', task: 'Look at refunds.', report: 'No, it cannot.', row: null, live: false, needs: false });
    expect(entry!.key).toBe(legacyKey(entry!.key.slice('legacy:'.length)));
  });

  it('lists both kinds together', () => {
    const entries = agentEntries({ infos: [info('a', { endedAt: at(3) })], sessions: [], timeline: [builtIn('No.')], turnLive: false });
    expect(entries.map((entry) => entry.key.split(':')[0]).sort()).toEqual(['agent', 'legacy']);
  });

  it('is empty for a session without any', () => {
    expect(agentEntries({ infos: [], sessions: [], timeline: [{ kind: 'user', ...base(), text: 'hi' }], turnLive: false })).toEqual([]);
  });
});

describe('where a click on a line in the log goes', () => {
  it('is the sub-agent with a session by its session id, else the legacy call by its log item', () => {
    expect(laneKey({ id: 'sa_a', row: { info: info('a') } as never })).toBe(agentKey('a'));
    expect(laneKey({ id: 'tool-7', row: null })).toBe(legacyKey('tool-7'));
  });

  it('names an entry the tab lists', () => {
    const item = builtIn('No.');
    const [entry] = agentEntries({ infos: [], sessions: [], timeline: [item], turnLive: false });
    expect(entry!.key).toBe(laneKey({ id: item.id, row: null }));
  });
});

describe('what a sub-agent waits on', () => {
  it('is the approvals nobody decided and one whole batch of questions in its order', () => {
    const items: TimelineItem[] = [
      { kind: 'approval', ...base(), approval: { id: 'ap1' } } as unknown as TimelineItem,
      { kind: 'approval', ...base(), approval: { id: 'ap2', decision: 'allow' } } as unknown as TimelineItem,
      question('q-answered', 'b0', 1, { answeredAt: at(1) }),
      question('q2', 'b1', 2),
      question('q1', 'b1', 1),
      question('q-next', 'b2', 1),
    ];
    const asks = pendingAsks(items);
    expect(asks.approvals.map((approval) => approval.id)).toEqual(['ap1']);
    expect(asks.questions.map((q) => q.id)).toEqual(['q1', 'q2']);
  });

  it('is one question when it has no batch, and nothing for an unread thread', () => {
    expect(pendingAsks([question('solo', undefined, 1), question('other', undefined, 1)]).questions.map((q) => q.id)).toEqual(['solo']);
    expect(pendingAsks(null)).toEqual({ approvals: [], questions: [] });
  });
});

// The wiring between the log and the panel is plain: a click sets one store signal and the panel acts on it.
describe('the teleport wiring', () => {
  it('has a click on a line in the log ask for the Sub-agents tab and no longer fold it open', () => {
    const lane = source('./components/SubagentLane.svelte');
    expect(lane).toContain('store.pendingSubagent = { key: laneKey(lane) }');
    expect(lane).toContain('onclick={teleport}');
    expect(lane).not.toContain('runFolds');
    expect(lane).not.toContain('aria-expanded');
  });

  it('has the panel open on it: it shows the tab, opened, and the Running tab holds no sub-agents', () => {
    const panel = source('./components/RightPanel.svelte');
    expect(panel).toMatch(/store\.pendingSubagent[\s\S]*revealAgent = wanted;\s*show\('subagents'\)/);
    expect(panel).toContain('workRows(store.background)');
    expect(source('./components/SubagentsPanel.svelte')).toContain('/abort');
  });
});
