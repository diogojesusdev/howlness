import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stageLine } from './stageLines';

describe('stageLine', () => {
  it('explains every stage howlness ships', () => {
    const source = fs.readFileSync(new URL('../../../../engine/src/features/openspec/stages.ts', import.meta.url), 'utf8');
    const names = [...source.matchAll(/^ {4}name: '([^']+)', step:/gm)].map((match) => match[1]!);
    expect(names.length).toBeGreaterThan(8);
    expect(names.filter((name) => !stageLine(name))).toEqual([]);
  });
  it('says nothing for a stage it does not know', () => {
    expect(stageLine('Load test')).toBeNull();
    expect(stageLine(null)).toBeNull();
  });
});
