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

    expect(ledger.add({ usd: 0.25 }, before)).toEqual({ usd: 0.25 });
    expect(ledger.today(midnight)).toEqual({ usd: 0 });
    expect(ledger.add({ usd: 0.4 }, midnight)).toEqual({ usd: 0.4 });
    expect(ledger.today(new Date(midnight.getTime() + 1))).toEqual({ usd: 0.4 });
  });

  it('adds dollars and credits together and persists the current day', () => {
    const file = ledgerFile();
    const at = new Date(2026, 11, 30, 12, 0, 0);
    const ledger = new DailySpendLedger(file);
    ledger.add({ usd: 0.42 }, at);
    expect(ledger.add({ usd: 0, credits: 3 }, at)).toEqual({ usd: 0.42, credits: 3 });

    expect(new DailySpendLedger(file).today(at)).toEqual({ usd: 0.42, credits: 3 });
  });

  it('does not lose small charges when adding them', () => {
    const ledger = new DailySpendLedger(ledgerFile());
    const at = new Date(2026, 11, 30, 12);
    for (let i = 0; i < 10; i += 1) ledger.add({ usd: 0.0000001 }, at);
    expect(ledger.today(at).usd).toBeCloseTo(0.000001, 12);
  });
});
