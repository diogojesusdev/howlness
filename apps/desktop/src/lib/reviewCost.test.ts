import { describe, expect, it } from 'vitest';
import { costLabel, costTitle, jiraCost, sumCosts } from './reviewCost';

describe('review cost', () => {
  it('shows one dollar total for Copilot and other backends', () => {
    expect(costLabel({ usd: 0, credits: 12.44 })).toBe('$0.12');
    expect(costLabel({ usd: 0, credits: 649.2 })).toBe('$6.49');
    expect(costLabel({ usd: 0.42 })).toBe('$0.42');
    expect(costLabel({ usd: 0.42, credits: 3 })).toBe('$0.45');
    expect(costLabel({ usd: 0, credits: 0.25 })).toBe('<$0.01');
    expect(costLabel(null)).toBe('');
    expect(costLabel({ usd: 0 })).toBe('');
    expect(costTitle(null, 'This review')).toContain('nothing yet');
    expect(costTitle({ usd: 0.42 }, 'This review')).toContain('$0.42');
    expect(costTitle({ usd: 0.42, credits: 3 }, 'This review')).toContain('$0.45');
  });

  it('totals a Jira item over distinct reviews plus its groups, and is empty when nothing was spent', () => {
    const one = { id: 'a', cost: { usd: 0.1 } };
    const two = { id: 'b', cost: { usd: 0, credits: 5 } };
    expect(jiraCost([one, two, { ...one }], [{ cost: { usd: 0.05 } }, { cost: null }])).toEqual({ usd: 0.15, credits: 5 });
    expect(jiraCost([{ id: 'x', cost: null }], [])).toBeNull();
    expect(sumCosts([])).toBeNull();
  });
});
