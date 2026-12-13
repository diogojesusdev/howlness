import type { UsageEntry } from '@howlness/protocol';
import { describe, expect, it } from 'vitest';
import { commandGroup, logUsage, mcpCall, usageOf } from '../src/usage.js';

const settings = { kubectl: { mode: 'read-only' as const }, gh: { mode: 'read-only' as const }, aws: { mode: 'disabled' as const } };

describe('usage derived from tool calls', () => {
  it('names the command group of a CLI invocation', () => {
    expect(commandGroup('kubectl', 'kubectl delete pod web')).toBe('delete');
    expect(commandGroup('gh', 'gh pr view 12 --json state')).toBe('pr view');
    expect(commandGroup('aws', 'aws ec2 describe-instances --region x')).toBe('ec2 describe-instances');
    expect(commandGroup('git', 'git')).toBe('(no subcommand)');
  });

  it('records each CLI tool of a shell command with its mode and what the mode did', () => {
    const events = usageOf('bash', { command: 'kubectl get pods && gh pr create --title x && git status' }, settings, true);
    expect(events).toEqual([
      { kind: 'cli', name: 'kubectl', detail: 'get', mode: 'read-only', outcome: 'allowed' },
      { kind: 'cli', name: 'gh', detail: 'pr create', mode: 'read-only', outcome: 'refused' },
      { kind: 'cli', name: 'git', detail: 'status', mode: 'read-write', outcome: 'allowed' },
    ]);
  });

  it('counts a disabled tool as refused and a read as allowed when the call passed', () => {
    expect(usageOf('bash', { command: 'aws s3 ls' }, settings, true)[0]).toMatchObject({ name: 'aws', mode: 'disabled', outcome: 'refused' });
    expect(usageOf('bash', { command: 'kubectl get pods' }, settings, false)[0]).toMatchObject({ outcome: 'allowed' });
  });

  it('ignores tools that are neither a shell nor an MCP tool', () => {
    expect(usageOf('read', { path: 'a.ts' }, settings, false)).toEqual([]);
    expect(usageOf('bash', { command: 'ls -la' }, settings, false)).toEqual([]);
  });

  it('reads the server of an MCP tool name', () => {
    expect(mcpCall('mcp__jira__create_issue')).toEqual({ server: 'jira', tool: 'create_issue' });
    expect(mcpCall('read')).toBeNull();
    expect(usageOf('mcp__jira__create_issue', {}, settings, false)).toEqual([{ kind: 'mcp', name: 'jira', detail: 'create_issue' }]);
  });

  it('folds calls into one entry per command group and one per server', () => {
    let cli: UsageEntry[] | undefined;
    cli = logUsage(cli, { kind: 'cli', name: 'kubectl', detail: 'get', mode: 'read-only', outcome: 'allowed' }, '2026-01-01T10:00:00.000Z');
    cli = logUsage(cli, { kind: 'cli', name: 'kubectl', detail: 'get', mode: 'read-only', outcome: 'allowed' }, '2026-01-01T10:05:00.000Z');
    cli = logUsage(cli, { kind: 'cli', name: 'kubectl', detail: 'delete', mode: 'read-only', outcome: 'refused' }, '2026-01-01T10:06:00.000Z');
    expect(cli).toHaveLength(2);
    expect(cli[0]).toMatchObject({ detail: 'get', count: 2, first: '2026-01-01T10:00:00.000Z', last: '2026-01-01T10:05:00.000Z' });
    let mcp: UsageEntry[] | undefined;
    mcp = logUsage(mcp, { kind: 'mcp', name: 'jira', detail: 'search' }, '2026-01-01T10:00:00.000Z');
    mcp = logUsage(mcp, { kind: 'mcp', name: 'jira', detail: 'create_issue' }, '2026-01-01T10:09:00.000Z');
    expect(mcp).toEqual([{ name: 'jira', detail: 'create_issue', first: '2026-01-01T10:00:00.000Z', last: '2026-01-01T10:09:00.000Z', count: 2 }]);
  });
});
