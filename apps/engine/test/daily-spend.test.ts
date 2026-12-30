import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DailySpendLedger } from '../src/daily-spend.js';
import { removeTempDir, tempDir } from './helpers/tmp.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) removeTempDir(dir);
});

function ledgerFile(): string {
  const dir = tempDir('daily-spend-');
  tempDirs.push(dir);
  return path.join(dir, 'daily-spend.json');
}

describe('DailySpendLedger', () => {
  it('starts a new total at local midnight', () => {
    const ledger = new DailySpendLedger(ledgerFile());
    const midnight = new Date(2026, 11, 30, 0, 0, 0);
    const before = new Date(midnight.getTime() - 1);

    expect(ledger.add({ usd: 0.25 }, 'openrouter', before)).toEqual({ usd: 0.25 });
    expect(ledger.today(midnight)).toEqual({ usd: 0 });
    expect(ledger.todayByBackend(midnight)).toEqual({});
    expect(ledger.add({ usd: 0.4 }, 'openrouter', midnight)).toEqual({ usd: 0.4 });
    expect(ledger.today(new Date(midnight.getTime() + 1))).toEqual({ usd: 0.4 });
  });

  it('adds dollars and credits together and persists the current day', () => {
    const file = ledgerFile();
    const at = new Date(2026, 11, 30, 12, 0, 0);
    const ledger = new DailySpendLedger(file);
    ledger.add({ usd: 0.42 }, 'openrouter', at);
    expect(ledger.add({ usd: 0, credits: 3 }, 'copilot', at)).toEqual({ usd: 0.42, credits: 3 });

    expect(new DailySpendLedger(file).today(at)).toEqual({ usd: 0.42, credits: 3 });
  });

  it('keeps each backend apart while the total still adds them up', () => {
    const file = ledgerFile();
    const at = new Date(2026, 11, 30, 12);
    const ledger = new DailySpendLedger(file);
    ledger.add({ usd: 0.25 }, 'openrouter', at);
    ledger.add({ usd: 0.4 }, 'deepseek', at);
    ledger.add({ usd: 0.1 }, 'deepseek', at);
    ledger.add({ usd: 0, credits: 3 }, 'copilot', at);

    expect(ledger.today(at)).toEqual({ usd: 0.75, credits: 3 });
    expect(ledger.todayByBackend(at)).toEqual({
      openrouter: { usd: 0.25 },
      deepseek: { usd: 0.5 },
      copilot: { usd: 0, credits: 3 },
    });
    const reloaded = new DailySpendLedger(file);
    expect(reloaded.todayByBackend(at)).toEqual(ledger.todayByBackend(at));
    expect(reloaded.today(at)).toEqual({ usd: 0.75, credits: 3 });
    // The all-backend totals stay at the top level, so an older engine still reads the file.
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject({ day: '2026-12-30', usd: 0.75, credits: 3 });
  });

  it('does not lose small charges when adding them', () => {
    const ledger = new DailySpendLedger(ledgerFile());
    const at = new Date(2026, 11, 30, 12);
    for (let i = 0; i < 10; i += 1) ledger.add({ usd: 0.0000001 }, 'deepseek', at);
    expect(ledger.today(at).usd).toBeCloseTo(0.000001, 12);
  });

  it('reads a file written before per-backend totals and keeps its day total', () => {
    const file = ledgerFile();
    const at = new Date(2026, 11, 30, 12);
    fs.writeFileSync(file, JSON.stringify({ day: '2026-12-30', usd: 0.42, credits: 3 }), 'utf8');
    const ledger = new DailySpendLedger(file);

    expect(ledger.today(at)).toEqual({ usd: 0.42, credits: 3 });
    expect(ledger.todayByBackend(at)).toEqual({});
  });

  it('attributes an earlier same-day total once to the backend that is active now', () => {
    const file = ledgerFile();
    const at = new Date(2026, 11, 30, 12);
    fs.writeFileSync(file, JSON.stringify({ day: '2026-12-30', usd: 0.42, credits: 3 }), 'utf8');
    const ledger = new DailySpendLedger(file);

    expect(ledger.adoptLegacy('deepseek', at)).toBe(true);
    expect(ledger.todayByBackend(at)).toEqual({ deepseek: { usd: 0.42, credits: 3 } });
    expect(ledger.today(at)).toEqual({ usd: 0.42, credits: 3 });
    // Calling it again (a second start that day) changes nothing and does not move the spend.
    expect(ledger.adoptLegacy('deepseek', at)).toBe(false);
    expect(ledger.adoptLegacy('openrouter', at)).toBe(false);
    expect(ledger.todayByBackend(at)).toEqual({ deepseek: { usd: 0.42, credits: 3 } });
    const reloaded = new DailySpendLedger(file);
    expect(reloaded.todayByBackend(at)).toEqual({ deepseek: { usd: 0.42, credits: 3 } });
    expect(reloaded.today(at)).toEqual({ usd: 0.42, credits: 3 });
  });

  it('leaves a legacy total from another day alone and ignores blank entries', () => {
    const file = ledgerFile();
    const at = new Date(2026, 11, 30, 12);
    fs.writeFileSync(file, JSON.stringify({ day: '2026-12-29', usd: 0.42, credits: 3 }), 'utf8');
    const ledger = new DailySpendLedger(file);

    expect(ledger.adoptLegacy('deepseek', at)).toBe(false);
    expect(ledger.today(at)).toEqual({ usd: 0 });
    expect(ledger.todayByBackend(at)).toEqual({});
    expect(ledger.add({ usd: 0, credits: 0 }, 'deepseek', at)).toEqual({ usd: 0 });
  });
});
