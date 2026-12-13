import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { toolTarget } from './toolTarget';

const call = (name: string, args: unknown, resultText = ''): Extract<TimelineItem, { kind: 'tool' }> =>
  ({ kind: 'tool', id: 't', at: '2026-01-01T00:00:00Z', name, title: name, args, resultText } as Extract<TimelineItem, { kind: 'tool' }>);

describe('toolTarget', () => {
  it('names the artifact a read_artifacts call read', () => {
    const found = toolTarget(call('read_artifacts', { id: 'art_1' }, '# Pending settings concepts (id art_1, html)\nbody'));
    expect(found?.label).toBe('Pending settings concepts');
    expect(found?.target).toEqual({ kind: 'artifact', id: 'art_1' });
  });
  it('has nothing for the artifact list', () => {
    expect(toolTarget(call('read_artifacts', {}))).toBeNull();
  });
  it('cuts the session folder off a file path and keeps the line range', () => {
    const found = toolTarget(call('read', { path: 'C:\\repo\\src\\a.ts', offset: 10, limit: 5 }), 'C:/repo');
    expect(found?.label).toBe('a.ts');
    expect(found?.target).toEqual({ kind: 'file', path: 'src/a.ts', from: 10, to: 14 });
  });
  it('ignores other tools', () => {
    expect(toolTarget(call('bash', { command: 'ls' }))).toBeNull();
  });
});
