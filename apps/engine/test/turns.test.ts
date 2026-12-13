import { describe, expect, it } from 'vitest';
import { LoopLag, TurnClock, type TurnStart, pushTurn, sanitizeTurns, turnVerdict, turnsText, TURNS_KEPT, type TurnRecord } from '../src/turns.js';
import { diagnosticsText } from '../src/coordination.js';

function clock(start: TurnStart) {
  let now = Date.parse('2026-12-13T10:00:00.000Z');
  const turn = new TurnClock(start, () => now);
  return { turn, advance: (ms: number) => { now += ms; } };
}

describe('TurnClock', () => {
  it('measures time to first output, tool wall time (parallel calls once) and failures', () => {
    const { turn, advance } = clock({ n: 3, prepMs: 120, queuedMs: 4500, from: 'app' });
    advance(1500);
    turn.activity();
    turn.toolStart();
    advance(1000);
    turn.toolStart();
    advance(2000);
    turn.toolEnd(true);
    advance(1000);
    turn.toolEnd(false);
    advance(500);
    turn.modelCall();
    const record = turn.end('done');
    expect(record).toMatchObject({ n: 3, from: 'app', queuedMs: 4500, prepMs: 120, firstEventMs: 1500, modelCalls: 1, toolCalls: 2, toolsFailed: 1, toolWallMs: 4000, durationMs: 6000, end: 'done' });
  });

  it('reports a turn that is still running, with what it waits on', () => {
    const { turn, advance } = clock({ n: 1, prepMs: 0 });
    advance(2000);
    turn.toolStart();
    advance(3000);
    const now = turn.snapshot();
    expect(now).toMatchObject({ runningMs: 5000, lastEventAgoMs: 3000, toolsRunning: 1, firstEventMs: 2000, toolWallMs: 3000 });
    expect(turnsText([], now, null)).toContain('RUNNING for 5.0s · 1 tool call running, last activity 3.0s ago');
  });

  it('keeps retries (capped) and the worst engine stall, and an error on a failed turn', () => {
    const { turn, advance } = clock({ n: 2, prepMs: 0 });
    for (let index = 0; index < 9; index += 1) { advance(1000); turn.retry(`engine retry ${index + 1}/9: 503`); }
    turn.lag(250);
    turn.lag(1800);
    turn.lag(40);
    const record = turn.end('error', 'Provider  returned\n503');
    expect(record.retries).toHaveLength(6);
    expect(record.retries[0]).toEqual({ afterMs: 1000, text: 'engine retry 1/9: 503' });
    expect(record.lagMaxMs).toBe(1800);
    expect(record.error).toBe('Provider returned 503');
    expect(record.firstEventMs).toBeNull();
  });
});

describe('turn records', () => {
  const base: TurnRecord = { n: 1, startedAt: '2026-12-13T10:00:00.000Z', prepMs: 10, firstEventMs: 100, durationMs: 1000, end: 'done', modelCalls: 1, toolCalls: 0, toolsFailed: 0, toolWallMs: 0, retries: [], lagMaxMs: 0 };

  it('keeps the newest turns only and drops stored garbage', () => {
    let turns: TurnRecord[] = [];
    for (let n = 1; n <= TURNS_KEPT + 5; n += 1) turns = pushTurn(turns, { ...base, n });
    expect(turns).toHaveLength(TURNS_KEPT);
    expect(turns[0]!.n).toBe(6);
    expect(sanitizeTurns([{ ...base }, 7, null, { n: 'x' }])).toEqual([base]);
    expect(sanitizeTurns(undefined)).toEqual([]);
  });

  it('says where a slow turn spent its time', () => {
    expect(turnVerdict({ ...base, durationMs: 40_000, toolWallMs: 35_000 })).toBe('mostly tools');
    expect(turnVerdict({ ...base, durationMs: 40_000, retries: [{ afterMs: 1, text: 'x' }] })).toBe('provider retries');
    expect(turnVerdict({ ...base, durationMs: 40_000, firstEventMs: 30_000 })).toBe('mostly waiting for the first model output');
    expect(turnVerdict({ ...base, durationMs: 9000, queuedMs: 20_000 })).toBe('mostly waiting in the queue');
    expect(turnVerdict({ ...base, durationMs: 40_000, lagMaxMs: 2500 })).toContain('the engine itself stalled up to 2.5s');
    expect(turnVerdict(base)).toBe('');
  });

  it('lists turns with their phases and puts the section into read_session diagnostics', () => {
    const slow: TurnRecord = { ...base, n: 4, durationMs: 65_000, toolWallMs: 60_000, toolCalls: 2, toolsFailed: 1, queuedMs: 7000, retries: [{ afterMs: 2000, text: 'engine retry 1/3: 503' }], end: 'error', error: 'Provider returned 503' };
    const text = diagnosticsText([{ kind: 'user', id: 'u', at: '2026-12-13T10:00:00.000Z', text: 'go' }], {
      state: 'idle',
      turns: turnsText([base, slow], null, { samples: 300, maxMs: 1500, p95Ms: 20, stalls: 3 }),
    });
    expect(text).toContain('#4 2026-12-13T10:00:00.000Z · queued 7.0s · start 10ms · first output 100ms · took 1m 05s · 1 model call · 2 tool calls (1m 00s running, 1 failed) · 1 provider retry · ended error → mostly tools');
    expect(text).toContain('retry after 2.0s: engine retry 1/3: 503');
    expect(text).toContain('error: Provider returned 503');
    expect(text).toContain('Slowest finished turn: #4, 1m 05s.');
    expect(text).toContain('worst stall 1.5s, p95 20ms, 3 stalls of 100ms or more. A stall that long delays every session');
  });
});

describe('LoopLag', () => {
  it('summarises how late the timer fired and tells listeners', () => {
    let now = 1_000_000;
    const lag = new LoopLag(() => now);
    const seen: number[] = [];
    const stop = lag.watch((ms) => seen.push(ms));
    // Ticks arrive 200 ms apart, except one that a blocked loop delivered 900 ms late.
    for (const late of [0, 0, 900, 0, 30]) { now += 200 + late; lag.sample(); }
    stop();
    expect(seen).toEqual([0, 0, 900, 0, 30]);
    expect(lag.summary()).toMatchObject({ samples: 5, maxMs: 900, stalls: 1 });
  });
});
