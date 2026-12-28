import { describe, expect, it } from 'vitest';
import { costLabel, costTitle, jiraCost, sumCosts } from './reviewCost';

describe('review cost', () => {
  it('shows credits for Copilot, dollars for the rest, both when mixed, and nothing for nothing', () => {
    expect(costLabel({ usd: 0, credits: 12.44 })).toBe('12.4 cr');
    expect(costLabel({ usd: 0, credits: 649.2 })).toBe('649 cr');
    expect(costLabel({ usd: 0.42 })).toBe('$0.42');
    expect(costLabel({ usd: 0.42, credits: 3 })).toBe('3 cr · $0.42');
    expect(costLabel(null)).toBe('');
    expect(costLabel({ usd: 0 })).toBe('');
    expect(costTitle(null, 'This review')).toContain('nothing yet');
    expect(costTitle({ usd: 0.42 }, 'This review')).toContain('$0.42');
  });

  it('totals a Jira item over distinct reviews plus its groups, and is empty when nothing was spent', () => {
    const one = { id: 'a', cost: { usd: 0.1 } };
    const two = { id: 'b', cost: { usd: 0, credits: 5 } };
    expect(jiraCost([one, two, { ...one }], [{ cost: { usd: 0.05 } }, { cost: null }])).toEqual({ usd: 0.15, credits: 5 });
    expect(jiraCost([{ id: 'x', cost: null }], [])).toBeNull();
    expect(sumCosts([])).toBeNull();
  });
});
