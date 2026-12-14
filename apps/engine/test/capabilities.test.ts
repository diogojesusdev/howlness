import { describe, expect, it } from 'vitest';
import { nextActionJsonSchema, describeNextActions, parseNextAction, resolveNextAction } from '@howlness/protocol';
import { capabilityDetail, capabilityRequest, capabilitySummary, type CapabilitySnapshot } from '../src/capabilities.js';
import { normalizeNextSteps } from '../src/next-steps.js';

const snapshot: CapabilitySnapshot = {
  cli: [
    { id: 'kubectl', name: 'kubectl', mode: 'read-only', defaultMode: 'read-only', installed: true, selected: 'prod-eu', identityNoun: 'context', overridden: false, identities: ['prod-eu', 'dev'], allowed: ['prod-eu', 'dev'] },
    { id: 'aws', name: 'AWS CLI', mode: 'disabled', defaultMode: 'read-only', installed: false, selected: null, identityNoun: 'profile', overridden: false, identities: [], allowed: [] },
    { id: 'gh', name: 'GitHub CLI', mode: 'read-only', defaultMode: 'read-only', installed: true, selected: 'octocat', identityNoun: 'account', overridden: false, identities: ['octocat', 'work-bot'], allowed: ['octocat', 'work-bot'] },
    { id: 'git', name: 'Git', mode: 'read-write', defaultMode: 'read-write', installed: true, selected: null, identityNoun: '', overridden: false, identities: [], allowed: [] },
  ],
  skills: [
    { name: 'ui-check', origin: 'builtin', enabled: true, optIn: false, overridden: false, description: 'Verify a change.', path: '/x/ui-check/SKILL.md' },
    { name: 'kubernetes', origin: 'builtin', enabled: false, optIn: true, overridden: false, description: 'Explore a cluster.', path: '/x/kubernetes/SKILL.md' },
  ],
  mcp: [
    { name: 'jira', origin: 'user', enabled: true, overridden: false, transport: 'stdio', tools: 12, disabledTools: 2, onRequest: false },
    { name: 'kubernetes', origin: 'user', enabled: false, overridden: false, transport: 'stdio', tools: 40, disabledTools: 0, onRequest: true },
  ],
  agents: [{ id: 'reviewer', name: 'Reviewer', origin: 'builtin', description: 'Reviews code.' }],
};

describe('capability summary and detail', () => {
  it('names every CLI tool with its mode, the skills that are off, and the MCP servers, in a few lines', () => {
    const text = capabilitySummary(snapshot);
    expect(text).toContain('kubectl read-only, contexts prod-eu, dev (default prod-eu; pass --context <name>, never kubectl config use-context); aws off, not installed; gh read-only, accounts octocat, work-bot (active octocat; gh auth switch changes it); git read/write');
    expect(text).toContain('Skills: 1 on; off: kubernetes');
    expect(text).toContain('jira on, kubernetes off');
    expect(text).toContain('request_capability');
    expect(text.split('\n').length).toBeLessThanOrEqual(7);
    expect(capabilitySummary(snapshot, false)).not.toContain('request_capability');
  });

  it('lists the detail of one kind or of all, with states and no secrets', () => {
    const cli = capabilityDetail(snapshot, 'cli');
    expect(cli).toContain('kubectl: read-only (default), installed, contexts prod-eu, dev (default prod-eu)');
    expect(cli).toContain('gh: read-only (default), installed, accounts octocat, work-bot (active octocat)');
    const none = capabilityDetail({ ...snapshot, cli: snapshot.cli.map((tool) => tool.id === 'gh' ? { ...tool, allowed: [] } : tool) }, 'cli');
    expect(none).toContain('gh: read-only (default), installed, no account allowed (all unticked)');
    expect(cli).toContain('aws: off, NOT installed');
    expect(cli).not.toContain('Skills');
    const all = capabilityDetail(snapshot);
    expect(all).toContain('kubernetes: OFF (ships off)');
    expect(all).toContain('[file: /x/kubernetes/SKILL.md]');
    expect(all).toContain('jira (user, stdio): on, 12 tools, 2 of them switched off');
    expect(all).toContain('reviewer');
  });
});

describe('why something is off', () => {
  const off: CapabilitySnapshot = {
    ...snapshot,
    scopeId: 'ws-1',
    mcp: [
      { name: 'kubernetes', origin: 'Plugin · token-core', enabled: false, overridden: false, transport: 'copilot cli', tools: 0, disabledTools: 0, onRequest: false, copilotCli: true, offBy: 'app' },
      { name: 'docs', origin: 'User', enabled: false, overridden: true, transport: 'copilot cli', tools: 0, disabledTools: 0, onRequest: false, copilotCli: true, offBy: 'workspace' },
    ],
  };

  it('says which level switched a server off, with a link that opens that setting', () => {
    const text = capabilityDetail(off, 'mcp');
    expect(text).toContain('kubernetes (Plugin · token-core, copilot cli): OFF');
    expect(text).toContain('howlness:settings/app/mcp/kubernetes');
    expect(text).toContain('howlness:settings/workspace/mcp/docs');
    expect(capabilitySummary(off)).toContain('kubernetes off');
  });

  it('asks app-wide for a server the Copilot CLI has off, and in the workspace for one only the workspace has off', () => {
    const app = capabilityRequest({ kind: 'mcp', name: 'kubernetes', state: 'on', reason: 'Need pods.' }, off);
    expect(app.ok && app.step.action).toEqual({ kind: 'capability', target: 'mcp', name: 'kubernetes', state: 'on' });
    const here = capabilityRequest({ kind: 'mcp', name: 'docs', state: 'on', reason: 'Need docs.' }, off);
    expect(here.ok && here.step.action).toMatchObject({ scope_id: 'ws-1' });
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
    expect(error({ kind: 'skill', name: 'ui-check', state: 'on' })).toContain('already on');
    expect(error({ kind: 'mcp', name: 'jira', state: 'on' })).toContain('already on');
    expect(error({ kind: 'cli', name: 'terraform', state: 'read-only' })).toContain('no CLI tool called terraform');
    expect(error({ kind: 'skill', name: 'nope', state: 'on' })).toContain('no skill called nope');
    expect(error({ kind: 'cli', name: 'kubectl', state: 'root' })).toContain('must be one of');
    expect(error({ kind: 'secret', name: 'x', state: 'on' })).toContain('kind must be');
    expect(error({ kind: 'cli', name: 'kubectl', state: 'read-write', reason: '' })).toContain('reason is required');
  });
});

describe('the capability card of a session with a workspace', () => {
  const scoped: CapabilitySnapshot = { ...snapshot, scopeId: 'f-scope-a' };

  it('says the change is for this workspace only, and carries the scope id in its action', () => {
    const result = capabilityRequest({ reason: 'I need to read the pods.', kind: 'cli', name: 'kubectl', state: 'read-write' }, scoped);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.step.hint).toContain('Only this workspace is affected');
    expect(result.step.action).toEqual({ kind: 'capability', target: 'cli', name: 'kubectl', state: 'read-write', scope_id: 'f-scope-a' });
  });

  it('resolves that action to an effect the UI applies to the workspace', () => {
    const parsed = parseNextAction({ kind: 'capability', target: 'skill', name: 'kubernetes', state: 'on', scope_id: 'f-scope-a' });
    expect(parsed.ok && resolveNextAction(parsed.action)).toEqual({ type: 'capability', target: 'skill', name: 'kubernetes', state: 'on', scopeId: 'f-scope-a' });
    // A card without a scope stays the app-wide setting.
    const plain = parseNextAction({ kind: 'capability', target: 'skill', name: 'kubernetes', state: 'on' });
    expect(plain.ok && resolveNextAction(plain.action)).toEqual({ type: 'capability', target: 'skill', name: 'kubernetes', state: 'on' });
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
