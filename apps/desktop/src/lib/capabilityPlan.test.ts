import { describe, expect, it } from 'vitest';
import { capabilityLevel, scopeRequestFor } from './capabilityPlan';

const cli = (state: string) => ({ target: 'cli' as const, name: 'aws', state });

describe('where a capability click lands', () => {
  it('sets the workspace for a session that has one', () => {
    expect(capabilityLevel(cli('read-only'), 'f-scope')).toBe('workspace');
    expect(capabilityLevel({ target: 'skill', name: 'jira', state: 'on' }, 'f-scope')).toBe('workspace');
  });

  it('sets the app-wide setting for a session with no workspace', () => {
    expect(capabilityLevel(cli('read-only'))).toBe('app');
    expect(capabilityLevel(cli('read-only'), null)).toBe('app');
  });

  it('installs a program app-wide even from a workspace: that is a fact about this machine', () => {
    expect(capabilityLevel(cli('installed'), 'f-scope')).toBe('app');
  });

  it('asks for exactly the switch the card promised', () => {
    expect(scopeRequestFor(cli('read-write'))).toEqual({ kind: 'cli', ids: ['aws'], value: 'read-write' });
    expect(scopeRequestFor({ target: 'skill', name: 'jira', state: 'on' })).toEqual({ kind: 'skill', ids: ['jira'], value: 'on' });
    expect(scopeRequestFor({ target: 'mcp', name: 'github', state: 'on' })).toEqual({ kind: 'mcp', ids: ['github'], value: 'on' });
  });
});
