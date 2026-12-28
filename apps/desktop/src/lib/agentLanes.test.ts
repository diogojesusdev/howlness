import { describe, expect, it } from 'vitest';
import type { SessionSummary, SubagentInfo, TimelineItem } from '@howlness/protocol';
import { agentReads, firstWords, laneBars, laneView, type LaneItem } from './agentLanes';
import { chapterRows, toChapters, type Chapter } from './chapters';
import { groupTimeline } from './processGroups';

let n = 0;
const base = () => ({ id: `i${(n += 1)}`, at: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString() });
const user = (): TimelineItem => ({ kind: 'user', ...base(), text: 'go' });
const say = (text: string): TimelineItem => ({ kind: 'assistant', ...base(), text });
const tool = (name: string, args: unknown, resultText?: string, ok: boolean | undefined = resultText === undefined ? undefined : true): Extract<TimelineItem, { kind: 'tool' }> =>
  ({ kind: 'tool', ...base(), callId: 'c', name, title: name, args, ok, resultText });
const sub = (childId: string, task: string, extra: object = {}): Extract<TimelineItem, { kind: 'subagent' }> =>
  ({ kind: 'subagent', ...base(), childId, name: `Is ${childId} safe?`, task, state: 'done', outcome: 'complete', text: 'Yes. It is.', ...extra });
const chapters = (items: TimelineItem[], running = false) =>
  toChapters(groupTimeline(items, running, true)).filter((entry): entry is Chapter => entry.kind === 'chapter');
const view = (item: LaneItem, extra: Partial<Parameters<typeof laneView>[1]> = {}) => laneView(item, { infos: [], sessions: [], reads: new Map(), turnLive: false, ...extra });
const copilot = (args: object, resultText?: string, ok?: boolean) => tool('tool', { agent_type: 'explore', description: 'Can a refund repeat?', prompt: 'Look at refunds.', ...args }, resultText, ok);

describe('sub-agents in a chapter', () => {
  it('belong to the chapter that started them, without the calls behind them', () => {
    const items = [user(), say("I'll check three places at once."), tool('task', { task: 'refunds' }, 'ok'), tool('task', { task: 'renewals' }, 'ok'),
      sub('a', 'refunds'), sub('b', 'renewals\n\nadded by a hook'), say("Only renewals can repeat. Now I'll fix them."), tool('edit', { path: 'a.ts' }, 'ok'), say('Fixed.')];
    const [first, second] = chapters(items);
    expect(first).toMatchObject({ title: 'Check three places at once', found: 'Only renewals can repeat.', active: false, aside: false });
    expect(first!.lanes).toHaveLength(2);
    expect(chapterRows(first!, true)).toEqual([]);
    expect(second!.lanes).toEqual([]);
  });

  it('are always in sight, also without a note and while the turn runs', () => {
    const [chapter] = chapters([user(), tool('task', { task: 'refunds' }), sub('a', 'refunds', { state: 'running', text: undefined })], true);
    expect(chapter).toMatchObject({ title: 'Handing work to a sub-agent', active: true });
    expect(chapter!.lanes).toHaveLength(1);
  });

  it('keeps a delegation that was refused as a step', () => {
    const [chapter] = chapters([user(), tool('task', { task: 'refunds' }, 'Too many sub-agents', false), say('Not possible.')]);
    expect(chapter).toMatchObject({ steps: 1, failed: true, lanes: [] });
  });

  it('includes the ones Copilot runs itself, next to ordinary steps', () => {
    const [chapter] = chapters([user(), tool('read', { path: 'a.ts' }, 'x'), copilot({}, 'No, it cannot.'), say('Done.')]);
    expect(chapter!.lanes).toHaveLength(1);
    expect(chapter!.steps).toBe(1);
    expect(chapterRows(chapter!, true)).toHaveLength(1);
  });
});

describe('laneView', () => {
  it('reads a howlness sub-agent from its info and session', () => {
    const item = sub('a', 'refunds', { state: 'running', text: undefined });
    const info = { childId: 'a', parentId: 'p', name: 'x', task: 'refunds', state: 'running', startedAt: '2026-01-01T00:00:00.000Z', tokens: 0, toolCalls: 0 } as SubagentInfo;
    const child = (state: string) => ({ id: 'a', title: 'x', state }) as unknown as SessionSummary;
    expect(view(item, { infos: [info], sessions: [child('running')] })).toMatchObject({ live: true, needs: false, endedAt: null, startedAt: Date.UTC(2026, 0, 1) });
    expect(view(item, { infos: [info], sessions: [child('needs')] })).toMatchObject({ live: true, needs: true });
    // The app stopped while it ran.
    expect(view(item, { infos: [info] })).toMatchObject({ live: false, word: 'interrupted', tone: 'warn' });
  });

  it('says in one word when it did not simply finish, and never repeats that in the report', () => {
    expect(view(sub('a', 't'))).toMatchObject({ word: '', report: 'Yes. It is.' });
    expect(view(sub('a', 't', { outcome: 'partial', text: '[partial: no database]\nTwo of three.' }))).toMatchObject({ word: 'partial', tone: 'warn', report: 'Two of three.' });
    expect(view(sub('a', 't', { state: 'error', outcome: null, text: 'The sub-agent failed.' }))).toMatchObject({ word: 'failed', tone: 'err' });
  });

  it('follows a Copilot sub-agent through its call', () => {
    expect(view(copilot({}), { turnLive: true })).toMatchObject({ name: 'Can a refund repeat?', task: 'Look at refunds.', live: true });
    expect(view(copilot({}))).toMatchObject({ live: false, word: 'interrupted' });
    expect(view(copilot({}, 'No.'))).toMatchObject({ live: false, word: '', report: 'No.' });
    expect(view(copilot({}, 'boom', false))).toMatchObject({ word: 'failed', tone: 'err' });
  });

  it('takes the report of a Copilot background sub-agent from where the agent read it', () => {
    const started = copilot({ mode: 'background' }, 'Agent started in background with agent_id: refunds. Use read_agent.');
    expect(view(started, { turnLive: true })).toMatchObject({ live: true, report: '' });
    const waiting = agentReads([tool('read_agent', { agent_id: 'refunds' }, 'Agent is still running. agent_id: refunds')]);
    expect(view(started, { turnLive: true, reads: waiting }).live).toBe(true);
    const done = agentReads([tool('read_agent', { agent_id: 'refunds' }, 'Agent completed. agent_id: refunds, status: completed\n\nNo, it cannot.')]);
    expect(view(started, { reads: done })).toMatchObject({ live: false, word: '', report: 'No, it cannot.' });
  });
});

describe('laneBars', () => {
  it('places each one in the time they all took', () => {
    const lane = (startedAt: number, endedAt: number | null) => ({ ...view(sub('a', 't')), startedAt, endedAt, live: endedAt === null });
    expect(laneBars([lane(0, 50), lane(25, null)], 100)).toEqual([{ left: 0, width: 50 }, { left: 25, width: 75 }]);
  });
});

describe('firstWords', () => {
  it('keeps whole sentences and skips a heading', () => {
    expect(firstWords('## Findings\n\n**No.** It cannot.')).toBe('No. It cannot.');
    expect(firstWords(`${'One sentence here. '.repeat(20)}`, 60)).toBe('One sentence here. One sentence here. One sentence here.');
    expect(firstWords('word '.repeat(80), 40).length).toBeLessThanOrEqual(40);
  });
});
