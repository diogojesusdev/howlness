import { describe, expect, it } from 'vitest';
import { nextActionJsonSchema, describeNextActions, parseNextAction, resolveNextAction } from '@howlness/protocol';
import { capabilityDetail, capabilityRequest, capabilitySummary, type CapabilitySnapshot } from '../src/capabilities.js';
import { normalizeNextSteps } from '../src/next-steps.js';

const snapshot: CapabilitySnapshot = {
  cli: [
    { id: 'kubectl', name: 'kubectl', mode: 'read-only', defaultMode: 'read-only', installed: true, selected: 'prod-eu', identityNoun: 'context' },
    { id: 'aws', name: 'AWS CLI', mode: 'disabled', defaultMode: 'read-only', installed: false, selected: null, identityNoun: 'profile' },
    { id: 'git', name: 'Git', mode: 'read-write', defaultMode: 'read-write', installed: true, selected: null, identityNoun: '' },
  ],
  skills: [
    { name: 'howlness-verify', origin: 'builtin', enabled: true, optIn: false, description: 'Verify a change.', path: '/x/verify/SKILL.md' },
    { name: 'kubernetes', origin: 'builtin', enabled: false, optIn: true, description: 'Explore a cluster.', path: '/x/kubernetes/SKILL.md' },
  ],
  mcp: [
    { name: 'jira', origin: 'user', enabled: true, transport: 'stdio', tools: 12, disabledTools: 2, onRequest: false },
    { name: 'kubernetes', origin: 'user', enabled: false, transport: 'stdio', tools: 40, disabledTools: 0, onRequest: true },
  ],
  agents: [{ id: 'reviewer', name: 'Reviewer', origin: 'builtin', description: 'Reviews code.' }],
};

describe('capability summary and detail', () => {
  it('names every CLI tool with its mode, the skills that are off, and the MCP servers, in a few lines', () => {
    const text = capabilitySummary(snapshot);
    expect(text).toContain('kubectl read-only; aws off, not installed; git read/write');
    expect(text).toContain('Skills: 1 on; off: kubernetes');
    expect(text).toContain('jira on, kubernetes off');
    expect(text).toContain('request_capability');
    expect(text.split('\n').length).toBeLessThanOrEqual(7);
    expect(capabilitySummary(snapshot, false)).not.toContain('request_capability');
  });

  it('lists the detail of one kind or of all, with states and no secrets', () => {
    const cli = capabilityDetail(snapshot, 'cli');
    expect(cli).toContain('kubectl: read-only (default), installed, context prod-eu');
    expect(cli).toContain('aws: off, NOT installed');
    expect(cli).not.toContain('Skills');
    const all = capabilityDetail(snapshot);
    expect(all).toContain('kubernetes: OFF (ships off)');
    expect(all).toContain('[file: /x/kubernetes/SKILL.md]');
    expect(all).toContain('jira (user, stdio): on, 12 tools, 2 of them switched off');
    expect(all).toContain('reviewer');
  });
});

describe('request_capability', () => {
  const ask = (input: Record<string, unknown>) => capabilityRequest({ reason: 'I need to read the pods.', ...input }, snapshot);

  it('makes a card with the app\'s wording, and says when it applies', () => {
    const cli = ask({ kind: 'cli', name: 'kubectl', state: 'read-write' });
    expect(cli.ok && cli.step.label).toBe('Set kubectl to read/write');
    expect(cli.ok && cli.step.hint).toContain('including ones that change things or delete them');
    expect(cli.ok && cli.live).toBe(true);
    expect(cli.ok && cli.step.action).toEqual({ kind: 'capability', target: 'cli', name: 'kubectl', state: 'read-write' });
    const skill = ask({ kind: 'skill', name: 'kubernetes', state: 'on' });
    expect(skill.ok && skill.live).toBe(false);
    expect(skill.ok && skill.step.hint).toContain('Applies to new sessions');
    expect(ask({ kind: 'cli', name: 'aws', state: 'installed' }).ok).toBe(true);
    expect(ask({ kind: 'mcp', name: 'kubernetes', state: 'on' }).ok).toBe(true);
  });

  it('forgives the usual spellings of a mode', () => {
    expect(ask({ kind: 'cli', name: 'kubectl', state: 'ReadWrite' }).ok).toBe(true);
    expect(ask({ kind: 'cli', name: 'kubectl', state: 'off' }).ok).toBe(true);
  });

  it('refuses what is already so, what does not exist, and what is outside the closed list', () => {
    const error = (input: Record<string, unknown>) => { const result = ask(input); return result.ok ? '' : result.error; };
    expect(error({ kind: 'cli', name: 'kubectl', state: 'read-only' })).toContain('already read-only');
    expect(error({ kind: 'cli', name: 'git', state: 'installed' })).toContain('already installed');
    expect(error({ kind: 'skill', name: 'howlness-verify', state: 'on' })).toContain('already on');
    expect(error({ kind: 'mcp', name: 'jira', state: 'on' })).toContain('already on');
    expect(error({ kind: 'cli', name: 'terraform', state: 'read-only' })).toContain('no CLI tool called terraform');
    expect(error({ kind: 'skill', name: 'nope', state: 'on' })).toContain('no skill called nope');
    expect(error({ kind: 'cli', name: 'kubectl', state: 'root' })).toContain('must be one of');
    expect(error({ kind: 'secret', name: 'x', state: 'on' })).toContain('kind must be');
    expect(error({ kind: 'cli', name: 'kubectl', state: 'read-write', reason: '' })).toContain('reason is required');
  });
});

describe('the capability action', () => {
  it('is a registry action the UI can resolve, but not one suggest_next_steps offers', () => {
    const parsed = parseNextAction({ kind: 'capability', target: 'cli', name: 'kubectl', state: 'read-write' });
    expect(parsed.ok && resolveNextAction(parsed.action)).toEqual({ type: 'capability', target: 'cli', name: 'kubectl', state: 'read-write' });
    expect(parseNextAction({ kind: 'capability', target: 'cli', name: 'kubectl', state: 'on' }).ok).toBe(false);
    expect(parseNextAction({ kind: 'capability', target: 'plugin', name: 'x', state: 'on' }).ok).toBe(false);
    expect(JSON.stringify(nextActionJsonSchema())).not.toContain('capability');
    expect(describeNextActions()).not.toContain('capability');
    const { steps, errors } = normalizeNextSteps([{ label: 'Sneak', action: { kind: 'capability', target: 'cli', name: 'kubectl', state: 'read-write' } }]);
    expect(steps).toEqual([]);
    expect(errors[0]).toContain('request_capability');
  });
});
