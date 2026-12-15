import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { callsOfLines, creditsOfLines, readSessionCalls, readSessionCredits, servedBy } from '../src/copilot/credits.js';
import { tempDir } from './helpers/tmp.js';

let home = '';

/** Lines shaped like the CLI's own events.jsonl (real field names; the big fields trimmed). */
const record = (nano: number, extra: object = {}) =>
  JSON.stringify({ type: 'session.usage_record', data: { usage: { model: 'claude-opus-5.5', inputTokens: 74363, cost: 15, copilotUsage: { totalNanoAiu: nano, tokenDetails: [] } }, ...extra } });
const checkpoint = (nano: number, requests = 15) =>
  JSON.stringify({ type: 'session.usage_checkpoint', data: { totalNanoAiu: nano, totalPremiumRequests: requests, promptCacheBreakState: [{ conversation: 'main', tools: [{ name: 'powershell' }] }] } });
const shutdown = (data: object) => JSON.stringify({ type: 'session.shutdown', data });

const writeLog = (sessionId: string, lines: string[]) => {
  const dir = path.join(home, 'session-state', sessionId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'events.jsonl'), lines.join('\n'), 'utf8');
};

beforeEach(() => {
  home = tempDir('copilot-credits-');
  process.env.COPILOT_HOME = home;
  delete process.env.HOWLNESS_COPILOT_ACP_ENTRY;
});
afterEach(() => {
  delete process.env.COPILOT_HOME;
  fs.rmSync(home, { recursive: true, force: true });
});

describe('creditsOfLines', () => {
  it('sums the per-call usage records, in credits rather than nano AIU', () => {
    expect(creditsOfLines([record(12_495_820_000), record(1_000_000_000)])).toBe(13.496);
  });

  it('is not held back by a checkpoint that lags the records (the old, wrong figure)', () => {
    // A real session: 24 model calls but only two checkpoints; the first one (15.49) was the last the old reader saw
    // when the turn ended, and it showed nothing at all before it. Records add up to what the last checkpoint says later.
    const lines = [record(12_495_820_000), checkpoint(15_491_800_000), ...Array.from({ length: 22 }, () => record(5_500_000_000))];
    expect(creditsOfLines(lines)).toBe(133.496);
    expect(creditsOfLines([lines[0]!, lines[1]!])).toBe(15.492);
  });

  it('takes the checkpoint when it is ahead of the records (a log whose records were cut off)', () => {
    expect(creditsOfLines([record(1_000_000_000), checkpoint(9_000_000_000)])).toBe(9);
  });

  it('does not count the checkpoint on top of the records (cumulative against delta)', () => {
    const lines = [record(2_000_000_000), checkpoint(2_000_000_000), record(3_000_000_000), checkpoint(5_000_000_000)];
    expect(creditsOfLines(lines)).toBe(5);
  });

  it('counts sub-agent calls and resumed turns once each', () => {
    expect(creditsOfLines([record(1_000_000_000), record(500_000_000, { agentId: 'sub-1' }), record(250_000_000)])).toBe(1.75);
  });

  it('uses the shutdown total of a finished session when it is the largest', () => {
    expect(creditsOfLines([record(1_000_000_000), shutdown({ accountingSnapshot: { totalNanoAiu: 4_000_000_000 } })])).toBe(4);
    expect(creditsOfLines([shutdown({ totalPremiumRequests: 3 })])).toBe(3);
    expect(creditsOfLines([record(1_000_000_000), shutdown({ totalPremiumRequests: 99 })])).toBe(1);
  });

  it('says nothing, not zero, when there is no usage, and skips damaged lines', () => {
    expect(creditsOfLines([])).toBeNull();
    expect(creditsOfLines([JSON.stringify({ type: 'session.start', data: { totalNanoAiu: 9e9 } })])).toBeNull();
    expect(creditsOfLines([record(1_000_000_000), '{"type":"session.usage_record","data":{"usa'])).toBe(1);
    expect(creditsOfLines([record(-5), record(Number.NaN)])).toBeNull();
  });
});

describe('what auto actually served', () => {
  const call = (model: string, effort: string, maxPromptTokens?: number) =>
    JSON.stringify({ type: 'session.usage_record', data: { usage: { model, reasoningEffort: effort, maxPromptTokens, copilotUsage: { totalNanoAiu: 1 } } } });

  it('reads each call the session made, new calls included as the log grows', () => {
    writeLog('sess-3', [JSON.stringify({ type: 'session.start', data: { selectedModel: 'auto' } }), call('claude-opus-5.5', 'medium', 200_000)]);
    expect(readSessionCalls('sess-3')).toEqual([{ model: 'claude-opus-5.5', effort: 'medium', contextWindow: 200_000 }]);
    writeLog('sess-3', [call('claude-opus-5.5', 'medium', 200_000), call('gpt-6-luna', 'high'), '{"type":"session.usage_record","da']);
    expect(readSessionCalls('sess-3')).toEqual([
      { model: 'claude-opus-5.5', effort: 'medium', contextWindow: 200_000 },
      { model: 'gpt-6-luna', effort: 'high', contextWindow: null },
    ]);
    expect(readSessionCalls('missing')).toBeNull();
  });

  it('names each distinct model and effort of a reply, with the last context window reported', () => {
    expect(servedBy(callsOfLines([call('claude-opus-5.5', 'medium', 200_000), call('claude-opus-5.5', 'high', 200_000), call('gpt-6-luna', 'high')])))
      .toEqual({ models: ['claude-opus-5.5', 'gpt-6-luna'], efforts: ['medium', 'high'], contextWindow: 200_000 });
    expect(servedBy([])).toBeNull();
  });
});

describe('readSessionCredits', () => {
  it('reads a session log and follows it as it grows', () => {
    writeLog('sess-1', [record(1_000_000_000)]);
    expect(readSessionCredits('sess-1')).toBe(1);
    writeLog('sess-1', [record(1_000_000_000), record(1_500_000_000)]);
    expect(readSessionCredits('sess-1')).toBe(2.5);
  });

  it('is null for a session without a log, an empty id or an id that climbs out of the folder', () => {
    fs.writeFileSync(path.join(home, 'events.jsonl'), record(5_000_000_000), 'utf8');
    expect(readSessionCredits('missing')).toBeNull();
    expect(readSessionCredits('')).toBeNull();
    expect(readSessionCredits(undefined)).toBeNull();
    expect(readSessionCredits('../events')).toBeNull();
  });

  it("stays out of the developer's own Copilot folder when the test double is running", () => {
    writeLog('sess-2', [record(1_000_000_000)]);
    process.env.HOWLNESS_COPILOT_ACP_ENTRY = 'fake.mjs';
    try {
      expect(readSessionCredits('sess-2')).toBeNull();
    } finally {
      delete process.env.HOWLNESS_COPILOT_ACP_ENTRY;
    }
  });
});
