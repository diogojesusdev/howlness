import { describe, expect, it } from 'vitest';
import { entryRows, skillRows, summaryUsageTotal, usageTotal } from './usageRows';

describe('session usage rows', () => {
  it('folds the loads of a skill into one row, newest first, with how it was loaded last', () => {
    const rows = skillRows([
      { at: '2026-01-01T10:00:00.000Z', name: 'a', how: 'picked' },
      { at: '2026-01-01T10:30:00.000Z', name: 'b', how: 'read' },
      { at: '2026-01-01T11:00:00.000Z', name: 'a', how: 'read' },
    ]);
    expect(rows.map((row) => row.name)).toEqual(['a', 'b']);
    expect(rows[0]).toMatchObject({ count: 2, how: 'auto', first: '2026-01-01T10:00:00.000Z', last: '2026-01-01T11:00:00.000Z' });
    expect(rows[1]).toMatchObject({ how: 'auto', count: 1 });
  });

  it('orders CLI and MCP entries by their last use', () => {
    const entries = [
      { name: 'x', detail: 'get', first: '2026-01-01T10:00:00.000Z', last: '2026-01-01T10:00:00.000Z', count: 1 },
      { name: 'y', detail: 'list', first: '2026-01-01T09:00:00.000Z', last: '2026-01-01T12:00:00.000Z', count: 3 },
    ];
    expect(entryRows(entries).map((entry) => entry.name)).toEqual(['y', 'x']);
  });

  it('counts distinct skills, CLI tools and MCP servers once each', () => {
    const entry = (name: string) => ({ name, detail: '', first: '', last: '', count: 1 });
    expect(usageTotal({
      skills: [{ at: '', name: 'a', how: 'picked' }, { at: '', name: 'a', how: 'read' }],
      cli: [entry('kubectl'), entry('kubectl'), entry('git')],
      mcp: [entry('jira')],
    })).toBe(4);
    expect(summaryUsageTotal({ skillsUsed: ['a'], cliUsed: ['git', 'gh'], mcpUsed: undefined })).toBe(3);
    expect(summaryUsageTotal({})).toBe(0);
  });
});
