import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { COST_PARTS, TOOL_GROUPS, type SessionTurnCost } from '@howlness/protocol';
import { CopilotLogReader } from '../src/copilot/usage-log.js';
import { CostRecorder, type CostedSession } from '../src/cost-recorder.js';
import { costsOf, measureMessages, scaleContext, splitCost, toolGroup } from '../src/cost-split.js';
import { costHint, DELETED, edges, internals, sessionCost, sessionForAgent, summarize, summaryForAgent, type CostNames, type SessionFacts } from '../src/cost-summary.js';
import { UsageLedger, type CallLine } from '../src/usage-ledger.js';
import { removeTempDir, tempDir } from './helpers/tmp.js';

const dirs: string[] = [];
const folder = (): string => {
  const dir = tempDir('costs-');
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) removeTempDir(dir);
});
const sum = (values: number[]) => values.reduce((all, value) => all + value, 0);

const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime();
const call = (over: Partial<CallLine> = {}): CallLine => ({
  k: 'call', t: at(10), b: 'openrouter', w: 'ws', s: 's1', r: 'r1', kind: 'Session', m: 'openrouter/vendor/big', e: 'high',
  u: [1000, 100, 9000, 0, 40], c: 0.1, cu: [0.04, 0.03, 0.03, 0], x: [6000, 500, 1500, 1000, 1000], g: [4000, 2000, 0, 0, 0, 0, 0], ...over,
});
const names = (sessions: Record<string, { title: string; clearedAt?: number }> = { s1: { title: 'Checkout' } }): CostNames => ({
  session: (id) => (sessions[id] ? { title: sessions[id]!.title, clearedAt: sessions[id]!.clearedAt ?? null } : null),
  workspace: (id) => (id === 'ws' ? 'Shop' : null),
});
const facts = (over: Partial<SessionFacts> = {}): SessionFacts => ({
  id: 's1', backend: 'openrouter', known: 0, clearedAt: null, prompts: [], compactions: [], smartCompact: true, limit: null, context: 20_000, window: 400_000, ...over,
});

describe('splitting the cost of a call', () => {
  it('adds up to the cost, with reasoning taken from the output', () => {
    const line = call();
    const parts = splitCost(line.cu, line.u, line.x);
    expect(sum(parts)).toBeCloseTo(0.1, 10);
    expect(parts[COST_PARTS.indexOf('reasoning')]).toBeCloseTo(0.012, 10);
    expect(parts[0]).toBeCloseTo(0.07 * 0.6, 10);
  });

  it('shares one total by the usual prices when the bill has no detail, and never loses it', () => {
    expect(sum(costsOf(2, [100, 50, 900, 0, -1], null))).toBeCloseTo(2, 10);
    expect(costsOf(2, [0, 0, 0, 0, -1], null)).toEqual([2, 0, 0, 0]);
  });

  it('keeps a reported size of the tool definitions and scales the rest to the prompt', () => {
    const scaled = scaleContext({ parts: [300, 100, 999, 400, 200], tools: TOOL_GROUPS.map((_, i) => (i ? 0 : 300)) }, 3000, 1000);
    expect(scaled.parts).toEqual([600, 200, 1000, 800, 400]);
    expect(scaleContext({ parts: [0, 0, 0, 0, 0], tools: [] }, 500).parts).toEqual([0, 0, 0, 0, 500]);
  });

  it('measures a PI context by what is in it', () => {
    const size = measureMessages([
      { role: 'user', content: 'x'.repeat(400) },
      { role: 'assistant', content: [{ type: 'text', text: 'y'.repeat(40) }, { type: 'toolCall', name: 'read', arguments: {} }] },
      { role: 'toolResult', toolName: 'read', content: [{ type: 'text', text: 'z'.repeat(800) }] },
    ], 's'.repeat(200), 77);
    expect(size.parts).toEqual([200, 2, 77, 50, 110]);
    expect(size.tools[TOOL_GROUPS.indexOf('files')]).toBe(200);
  });

  it('knows the kinds of tool of both backends', () => {
    expect(['view', 'bash', 'rg', 'web_fetch', 'ui_open', 'todo_write'].map((name) => toolGroup(name))).toEqual(['files', 'shell', 'search', 'web', 'browser', 'other']);
    expect(toolGroup('jira_search', true)).toBe('mcp');
  });
});

const usage = (n: number, over: Record<string, unknown> = {}) => JSON.stringify({
  type: 'session.usage_record', timestamp: new Date(at(10) + n * 1000).toISOString(),
  data: { usage: {
    model: 'gpt', reasoningEffort: 'high', inputTokens: 10_000, outputTokens: 200, cacheReadTokens: 8000, cacheWriteTokens: 0, reasoningTokens: 50,
    toolTokenCount: 2000, maxPromptTokens: 128_000, duration: 1500, copilotUsage: { totalNanoAiu: 3e9, tokenDetails: [] }, ...over,
  } },
});
const event = (type: string, data: unknown, agentId?: string) => JSON.stringify({ type, data, ...(agentId ? { agentId } : {}) });

describe('reading the Copilot log', () => {
  it('returns only new calls, also when a line is still being written', () => {
    const file = path.join(folder(), 'events.jsonl');
    const reader = new CopilotLogReader(file);
    expect(reader.read()).toEqual([]);
    const second = usage(2);
    fs.writeFileSync(file, [
      event('system.message', { content: 's'.repeat(4000) }),
      event('user.message', { content: `<harness_instructions>${'h'.repeat(3951)}</harness_instructions>${'u'.repeat(4000)}` }),
      usage(1), second.slice(0, 50),
    ].join('\n'));
    const [first] = reader.read();
    expect(first).toMatchObject({ n: 1, turn: 1, credits: 3, ms: 1500, tokens: [2000, 200, 8000, 0, 50], subagent: false });
    // The 8,000 tokens beside the tools: a third is the user's, the rest is the system prompt and howlness's instructions.
    expect(first!.context.parts[2]).toBe(2000);
    expect(first!.context.parts[3]).toBeGreaterThan(5300);
    expect(sum(first!.context.parts)).toBeCloseTo(10_000, -1);
    fs.appendFileSync(file, `${second.slice(50)}\n`);
    expect(reader.read().map((item) => item.n)).toEqual([2]);
    expect(reader.read()).toEqual([]);
  });

  it('keeps a sub-agent apart and starts the count again after a compaction', () => {
    const file = path.join(folder(), 'events.jsonl');
    fs.writeFileSync(file, `${[
      event('user.message', { content: 'u'.repeat(400) }),
      event('tool.execution_start', { toolCallId: 'a', toolName: 'view' }),
      event('tool.execution_complete', { toolCallId: 'a', result: { content: 'r'.repeat(40_000) } }),
      event('user.message', { content: 'child' }, 'agent-1'),
      usage(1), usage(2).replace('"type"', '"agentId":"agent-1","type"'),
      event('session.compaction_complete', { success: true, summaryContent: 'short' }),
      usage(3),
    ].join('\n')}\n`);
    const calls = new CopilotLogReader(file).read();
    expect(calls.map((item) => item.subagent)).toEqual([false, true, false]);
    expect(calls[0]!.context.parts[0]).toBeGreaterThan(7000);
    expect(calls[1]!.context.parts[0]).toBe(0);
    expect(calls[2]!.context.parts[0]).toBe(0);
  });

  it('counts the call that wrote a compaction summary, which no usage record has', () => {
    const file = path.join(folder(), 'events.jsonl');
    fs.writeFileSync(file, `${JSON.stringify({ type: 'session.compaction_complete', timestamp: new Date(at(10)).toISOString(), data: { success: true, summaryContent: 'short', compactionTokensUsed: { model: 'gpt', inputTokens: 500, outputTokens: 50, copilotUsage: { totalNanoAiu: 2e9 } } } })}\n${usage(1)}\n`);
    expect(new CopilotLogReader(file).read().map((item) => [item.n, item.credits])).toEqual([[1, 2], [2, 3]]);
  });
});

describe('the usage ledger', () => {
  it('survives a restart, a torn last line and a damaged one', () => {
    const dir = folder();
    new UsageLedger(dir).add(call());
    const file = path.join(dir, fs.readdirSync(dir)[0]!);
    fs.appendFileSync(file, '{"k":"call","t":1');
    const again = new UsageLedger(dir);
    again.add(call({ r: 'r2' }));
    expect(new UsageLedger(dir).ofSession('s1').map((line) => line.r)).toEqual(['r1', 'r2']);
  });

  it('stores numbers and ids, never text or paths', () => {
    const dir = folder();
    const record: CostedSession = { id: 's1', scopeId: 'ws', backend: 'openrouter', model: 'm', thinking: 'high' };
    const recorder = new CostRecorder({ session: () => record, version: '1', ledger: new UsageLedger(dir) });
    recorder.runStarted('s1', 'r1');
    recorder.pi(record, { input: 10, output: 5, cost: { total: 0.5 } }, { context: measureMessages([{ role: 'user', content: 'SECRET words' }], 'SECRET system', 0) });
    recorder.own('auto-approval', record, { backend: 'openrouter', model: 'm', usage: { input: 1, cost: { total: 0.1 } }, system: 'SECRET', prompt: 'SECRET' });
    recorder.runEnded(record, 'r1', 'done', 900, 'reply');
    const text = fs.readdirSync(dir).map((name) => fs.readFileSync(path.join(dir, name), 'utf8')).join('');
    expect(text.trim().split('\n')).toHaveLength(3);
    expect(text).not.toContain('SECRET');
  });
});

describe('who a call counts for', () => {
  const sessions: Record<string, CostedSession> = {
    root: { id: 'root', scopeId: 'ws', kind: 'work' },
    child: { id: 'child', scopeId: 'ws', parentId: 'root' },
    grandchild: { id: 'grandchild', scopeId: 'ws', parentId: 'child' },
    side: { id: 'side', scopeId: 'ws', sideOf: 'root' },
    check: { id: 'check', scopeId: 'ws', hookRun: { hookId: 'auto-approve', sessionId: 'child' } },
    tracker: { id: 'tracker', scopeId: 'ws', hookRun: { hookId: 'session-tracker', sessionId: null } },
  };
  const recorder = () => new CostRecorder({ session: (id) => sessions[id] ?? null, version: '1', ledger: new UsageLedger(folder()) });

  it('gives sub-agents, side chats and checks to the session that started them', () => {
    const made = recorder();
    expect(made.owner(sessions.grandchild!)).toMatchObject({ session: 'root', sub: 'grandchild' });
    expect(made.owner(sessions.side!)).toMatchObject({ session: 'root', sub: 'side' });
    expect(made.owner(sessions.check!)).toMatchObject({ session: 'root', own: 'auto-approval' });
    expect(made.owner(sessions.tracker!)).toMatchObject({ session: '', own: 'tracker' });
    expect(made.owner(sessions.root!)).toEqual({ session: 'root', root: sessions.root });
  });

  it('files a sub-agent under the turn that is running, and counts one turn', () => {
    const made = recorder();
    made.runStarted('root', 'turn-1');
    made.pi(sessions.root!, { input: 10, cost: { total: 1 } });
    made.runStarted('child', 'child-turn');
    made.pi(sessions.child!, { input: 10, cost: { total: 2 } });
    made.runEnded(sessions.child!, 'child-turn', 'done', 5);
    made.runEnded(sessions.root!, 'turn-1', 'done', 50);
    const cost = sessionCost(made.ledger, facts({ id: 'root' }));
    expect(cost.turns).toHaveLength(1);
    expect(cost.turns[0]).toMatchObject({ cost: 3, subagents: 2, ms: 50, end: 'done' });
  });

  it('never counts a Copilot call twice, also after a restart', () => {
    const logs = folder();
    const dir = folder();
    fs.mkdirSync(path.join(logs, 'cli-1'));
    const file = path.join(logs, 'cli-1', 'events.jsonl');
    fs.writeFileSync(file, `${event('user.message', { content: 'hi' })}\n${usage(1)}\n${usage(2)}\n`);
    const before = process.env.HOWLNESS_COPILOT_LOG_DIR;
    process.env.HOWLNESS_COPILOT_LOG_DIR = logs;
    try {
      const record: CostedSession = { id: 'c1', scopeId: 'ws', backend: 'copilot', copilotSessionId: 'cli-1' };
      const open = () => new CostRecorder({ session: () => record, version: '1', ledger: new UsageLedger(dir) });
      const first = open();
      first.copilot(record);
      first.copilot(record);
      fs.appendFileSync(file, `${usage(3)}\n`);
      const second = open();
      second.copilot(record);
      expect(second.ledger.ofSession('c1').map((line) => line.n)).toEqual([1, 2, 3]);
      // Three credits a call, at a cent each.
      expect(sessionCost(second.ledger, facts({ id: 'c1', backend: 'copilot' })).total).toBeCloseTo(0.09, 10);
    } finally {
      if (before === undefined) delete process.env.HOWLNESS_COPILOT_LOG_DIR;
      else process.env.HOWLNESS_COPILOT_LOG_DIR = before;
    }
  });
});

describe('summaries', () => {
  const ledgerOf = (...lines: Parameters<UsageLedger['add']>[0][]) => {
    const ledger = new UsageLedger(folder());
    lines.forEach((line) => ledger.add(line));
    return ledger;
  };
  const december = { backend: 'openrouter' as const, workspace: 'ws', from: at(1, 0), to: at(31, 0), bucket: 'day' as const };

  it('gives every bar its cost and every grouping the same total', () => {
    const result = summarize(ledgerOf(
      call(), call({ t: at(12), r: 'r2', c: 0.4, m: 'openrouter/vendor/small', e: 'off', limit: 100_000, plain: true }),
      call({ t: at(12), r: 'r3', s: 'gone', c: 0.2 }), call({ t: at(12), s: '', r: 'x', own: 'tracker', c: 0.05 }),
      call({ t: at(12), b: 'copilot', c: 500 }), call({ t: at(12), w: 'other', c: 9 }),
      { k: 'turn', t: at(12), s: 'gone', r: 'r3', ms: 4000, end: 'aborted' },
    ), names(), december);
    const total = 0.1 + 0.4 + 0.2 + 0.05;
    const add = (rows: Array<{ cells: Array<{ cost: number }> }>) => sum(rows.flatMap((row) => row.cells.map((cell) => cell.cost)));
    expect(sum(result.bars.map((bar) => bar.cost))).toBeCloseTo(total, 10);
    expect(result.bars[9]!.cost).toBeCloseTo(0.1, 10);
    expect(result.bars[11]!.top).toBe('Checkout');
    expect(add(result.groups.kinds)).toBeCloseTo(total, 10);
    expect(add(result.groups.workspaces)).toBeCloseTo(total, 10);
    expect(result.groups.models.map((row) => row.name)).toEqual(['small', 'big · high']);
    expect(result.groups.smart.map((row) => row.name)).toEqual(['Smart compact off', 'Smart compact on']);
    expect(result.groups.sessions.find((row) => row.id === DELETED)).toMatchObject({ name: 'Deleted sessions' });
    expect(result.groups.sessions.find((row) => row.id === DELETED)?.open).toBeUndefined();
    expect(sum(result.wasted.map((cell) => cell.cost))).toBeCloseTo(0.2, 10);
    expect(sum(result.total.map((cell) => cell.turns))).toBe(3);
  });

  it('moves a cleared conversation to the deleted sessions and out of the session itself', () => {
    const ledger = ledgerOf(call(), call({ t: at(12), r: 'r2', c: 0.3 }));
    const cleared = names({ s1: { title: 'Checkout', clearedAt: at(11) } });
    const rows = summarize(ledger, cleared, december).groups.sessions;
    expect(rows.map((row) => [row.name, sum(row.cells.map((cell) => cell.cost))])).toEqual([['Checkout', 0.3], ['Deleted sessions', 0.1]]);
    expect(sessionCost(ledger, facts({ clearedAt: at(11) })).total).toBeCloseTo(0.3, 10);
  });

  it('counts failed turns per row, and says how a turn\'s context grew', () => {
    const ledger = ledgerOf(
      call({ u: [1000, 10, 0, 0, 0] }), call({ t: at(10, 13), u: [5000, 10, 0, 0, 0] }), call({ t: at(20), r: 'r2' }),
      { k: 'turn', t: at(20), s: 's1', r: 'r2', ms: 5, end: 'aborted' },
    );
    const row = summarize(ledger, names(), december).groups.models[0]!;
    expect(row.cells.reduce((sum, cell) => sum + cell.failed, 0)).toBe(1);
    expect(row.cells.reduce((sum, cell) => sum + cell.turns, 0)).toBe(2);
    expect(sessionCost(ledger, facts()).turns[0]).toMatchObject({ contextStart: 1000, context: 5000 });
    expect(sessionCost(ledger, facts()).turns[0]!.tools).toHaveLength(7);
  });

  it('says when the period before was not recorded in full', () => {
    const ledger = ledgerOf(call(), call({ t: at(20), r: 'r2' }));
    expect(summarize(ledger, names(), { ...december, from: at(15, 0), to: at(22, 0) }).before).toMatchObject({ complete: false });
    const later = summarize(ledger, names(), { ...december, from: at(20, 0), to: at(21, 0) }).before;
    expect(later).toMatchObject({ complete: true, from: at(19, 0), to: at(20, 0) });
  });

  it('cuts bars by local days and months, over a change of the clock too', () => {
    const days = edges(new Date(2026, 2, 27).getTime(), new Date(2026, 3, 1).getTime(), 'day');
    expect(days).toHaveLength(5);
    expect(days.every((bar) => new Date(bar.from).getHours() === 0)).toBe(true);
    expect(edges(new Date(2026, 0, 1).getTime(), new Date(2027, 0, 1).getTime(), 'month')).toHaveLength(12);
  });

  it('counts marks for the setup of the turn they are on', () => {
    const ledger = ledgerOf(call(), { k: 'turn', t: at(10), s: 's1', r: 'r1', ms: 1, end: 'done', reply: 'a1' },
      { k: 'mark', t: at(10), s: 's1', reply: 'a1', v: 1 }, { k: 'mark', t: at(11), s: 's1', reply: 'a1', v: -1 });
    expect(summarize(ledger, names(), december).groups.models[0]).toMatchObject({ down: 1 });
    ledger.add({ k: 'mark', t: at(12), s: 's1', reply: 'a1', v: 0 });
    expect(summarize(ledger, names(), december).groups.models[0]!.down).toBeUndefined();
  });

  it('answers a year of 40,000 calls in under 300 ms', () => {
    const ledger = new UsageLedger(folder()).load();
    const start = new Date(2026, 0, 1).getTime();
    for (let n = 0; n < 40_000; n += 1) ledger.calls.push(call({ t: start + n * 780_000, s: `s${n % 400}`, r: `r${n >> 3}`, m: `openrouter/v/m${n % 6}` }));
    const run = () => {
      const from = performance.now();
      summarize(ledger, names(), { backend: 'openrouter', workspace: null, from: start, to: new Date(2027, 0, 1).getTime(), bucket: 'month' });
      return performance.now() - from;
    };
    // The fastest of three: other test files share the processor.
    expect(Math.min(run(), run(), run())).toBeLessThan(300);
  });

  it('hands an agent plain figures without the per-bar detail', () => {
    const ledger = ledgerOf(call(), call({ t: at(12), r: 'r2', s: 's2' }));
    const text = summaryForAgent(summarize(ledger, names({ s1: { title: 'A' }, s2: { title: 'B' } }), december), 1) as { sessions: { left_out: number; rows: unknown[] }; total: { cost_usd: number; turns: number } };
    expect(text.sessions).toMatchObject({ left_out: 1, rows: [{ session_id: 's1' }] });
    expect(text.total).toMatchObject({ cost_usd: 0.2, turns: 2, cost_per_turn_usd: 0.1 });
    expect(sessionForAgent(sessionCost(ledger, facts()), 5)).toMatchObject({ cost_usd: 0.1, costliest_turns: [{ turn: 1 }] });
  });
});

describe('a session turn by turn', () => {
  it('names each turn, and shows known cost that no call explains as other', () => {
    const ledger = new UsageLedger(folder());
    ledger.add(call({ t: at(10, 9), ms: 1000 }));
    ledger.add(call({ t: at(10, 11), r: 'r2', u: [50_000, 10, 0, 0, -1] }));
    const cost = sessionCost(ledger, facts({
      known: 0.5, compactions: [at(10, 10)],
      prompts: [{ id: 'u1', at: at(10, 9) - 5000, text: 'First' }, { id: 'u2', at: at(10, 11) - 5000, text: 'Second' }],
    }));
    expect(cost.turns.map((turn) => [turn.n, turn.prompt, turn.itemId, turn.cold, turn.compacted])).toEqual([[1, 'First', 'u1', false, true], [2, 'Second', 'u2', true, false]]);
    expect(cost.other).toBeCloseTo(0.3, 10);
    expect(cost.total).toBeCloseTo(0.5, 10);
    expect(cost.start).toBe(10_000);
  });
});

describe('cost hints', () => {
  const turn = (over: Partial<SessionTurnCost>): SessionTurnCost => ({
    id: 'r', n: 1, at: 0, prompt: '', itemId: null, cost: 0.1, calls: 1, subagents: 0, own: 0, context: 20_000, ms: 1, end: 'done', models: [], parts: [], cold: false, compacted: false, ...over,
  });
  const usual = [turn({ id: 'a' }), turn({ id: 'b' })];
  const costly = turn({ id: 'c', cost: 2, context: 200_000 });

  it('offers a lower limit only after an unusually costly turn with a large context', () => {
    expect(costHint([...usual, costly], facts(), costly, false)).toMatchObject({ kind: 'lower-context', limit: 100_000 });
    expect(costHint([...usual, costly], facts({ limit: 120_000 }), costly, false)).toBeNull();
    const small = turn({ cost: 2, context: 60_000 });
    expect(costHint([...usual, small], facts(), small, false)).toBeNull();
    const normal = [turn({ cost: 1.8 }), turn({ cost: 1.9 }), costly];
    expect(costHint(normal, facts(), costly, false)).toBeNull();
  });

  it('offers the default size on Copilot only when the long one is in use', () => {
    expect(costHint([...usual, costly], facts({ backend: 'copilot', limit: 'long_context' }), costly, false)).toMatchObject({ limit: 'default' });
    expect(costHint([...usual, costly], facts({ backend: 'copilot', limit: 'default' }), costly, false)).toBeNull();
  });

  it('leaves a large context alone while Smart compact looks after it', () => {
    expect(costHint(usual, facts({ context: 300_000 }), usual[1]!, true)).toBeNull();
    expect(costHint(usual, facts({ context: 300_000, smartCompact: false }), usual[1]!, true)).toMatchObject({ kind: 'carry-over' });
    expect(costHint(usual, facts({ context: 300_000, smartCompact: false }), usual[1]!, false)).toMatchObject({ kind: 'smart-compact' });
    expect(costHint(usual, facts({ context: 80_000, smartCompact: false }), usual[1]!, true)).toBeNull();
  });
});

describe('howlness internals', () => {
  it('costs a section by what its tokens cost to carry, and shows its last change of size', () => {
    const ledger = new UsageLedger(folder());
    const start = (s: string, t: number, tokens: number) => ledger.addStart({ k: 'start', t, b: 'openrouter', s, v: '1', instructions: { Principles: tokens }, definitions: { howlness: 900 }, system: { Other: 100 } });
    start('s1', at(9), 1000);
    start('s1', at(9), 1000);
    start('s2', at(11), 800);
    ledger.add(call());
    ledger.add(call({ own: 'hook', c: 0.02 }));
    const result = internals(ledger, { backend: 'openrouter', from: at(1), to: at(30), version: '2' });
    expect(ledger.starts).toHaveLength(2);
    expect(result.start).toEqual({ definitions: 900, system: 100, instructions: 800 });
    // $0.07 for reading 10,000 tokens, 1,000 of them this section.
    expect(result.instructions[0]).toMatchObject({ tokens: 800, sessions: 1, change: { by: -200, at: at(11) } });
    expect(result.instructions[0]!.cost).toBeCloseTo(0.007, 10);
    expect(result.own.find((entry) => entry.kind === 'hook')).toMatchObject({ calls: 1, cost: 0.02 });
  });
});
