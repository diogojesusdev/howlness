import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sessionCredits } from '../src/copilot/host.js';
import { tempDir } from './helpers/tmp.js';

let home = '';

/** One line of the CLI's own event log; only the usage checkpoints matter here. */
const checkpoint = (totalNanoAiu: number) => JSON.stringify({ type: 'session.usage_checkpoint', data: { totalNanoAiu } });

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

describe('Copilot session credits', () => {
  it('reads the last usage checkpoint, in credits rather than nano-AIU', () => {
    writeLog('s1', [checkpoint(1_000_000_000), checkpoint(2_500_000_000)]);
    expect(sessionCredits('s1')).toBe(2.5);
    writeLog('s2', [checkpoint(123_456_789)]);
    expect(sessionCredits('s2')).toBe(0.12);
  });

  it('takes the newest total when the CLI writes other events in between', () => {
    writeLog('s3', [
      JSON.stringify({ type: 'session.start', data: { totalNanoAiu: 9_000_000_000 } }),
      checkpoint(3_000_000_000),
      JSON.stringify({ type: 'session.end', data: {} }),
      checkpoint(4_000_000_000),
    ]);
    expect(sessionCredits('s3')).toBe(4);
  });

  it('says nothing rather than zero when no checkpoint has landed yet', () => {
    writeLog('s4', []);
    expect(sessionCredits('s4')).toBeNull();
    expect(sessionCredits('missing')).toBeNull();
    expect(sessionCredits('')).toBeNull();
    expect(sessionCredits(undefined)).toBeNull();
  });

  it('survives a half-written last line while the CLI is still running', () => {
    writeLog('s5', [checkpoint(1_500_000_000), '{"type":"session.usage_checkp']);
    expect(sessionCredits('s5')).toBe(1.5);
  });

  it('never reads a session id that could climb out of the session folder', () => {
    fs.writeFileSync(path.join(home, 'events.jsonl'), checkpoint(5_000_000_000), 'utf8');
    expect(sessionCredits('../events')).toBeNull();
  });

  it('stays out of the developer\'s own Copilot folder when the test double is running', () => {
    writeLog('s6', [checkpoint(1_000_000_000)]);
    process.env.HOWLNESS_COPILOT_ACP_ENTRY = 'fake.mjs';
    try {
      expect(sessionCredits('s6')).toBeNull();
    } finally {
      delete process.env.HOWLNESS_COPILOT_ACP_ENTRY;
    }
  });
});
