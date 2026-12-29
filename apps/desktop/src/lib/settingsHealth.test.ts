import { describe, expect, it } from 'vitest';
import { settingsHealth, settingsHealthFor, settingsHealthTip, worstSeverity } from './settingsHealth';

const healthyHosts = { hosts: ['github.com'], available: { gh: true, hosts: ['github.com'] } };
const models = [{ provider: 'openrouter', id: 'anthropic/claude-sonnet-5.5' }];
const base = {
  backend: 'openrouter' as const,
  settings: { backend: 'openrouter' as const, jiraBaseUrl: 'https://jira.example.com' },
  models,
  openrouter: true,
};

const ids = (issues: ReturnType<typeof settingsHealth>) => issues.map((issue) => `${issue.id}:${issue.severity}`);

describe('settings health', () => {
  it('is empty for a healthy config', () => {
    expect(settingsHealth(base, healthyHosts)).toEqual([]);
    expect(worstSeverity([])).toBeNull();
  });

  it('says nothing about Jira until a workspace turns out to use it', () => {
    const none = { ...base, settings: { ...base.settings, jiraBaseUrl: '' } };
    expect(settingsHealth(none, healthyHosts)).toEqual([]);
    expect(settingsHealth({ ...none, scopes: [{ label: 'store', openspec: { usesJira: false } }] } as never, healthyHosts)).toEqual([]);
  });

  it('flags a missing Jira base URL only as a warning', () => {
    const issues = settingsHealth({ ...base, settings: { ...base.settings, jiraBaseUrl: '' }, scopes: [{ label: 'store', openspec: { usesJira: true } }] } as never, healthyHosts);
    expect(ids(issues)).toEqual(['jira-missing:warning']);
    expect(settingsHealthFor(issues, { section: 'setup', subTab: 'jira' })).toMatchObject({ severity: 'warning' });
    expect(settingsHealthFor(issues, { section: 'setup', subTab: 'backend' })).toBeNull();
  });

  it('flags the active backend when it is not usable', () => {
    expect(ids(settingsHealth({ ...base, openrouter: false }, healthyHosts))).toEqual(['backend-key:error']);
    expect(ids(settingsHealth({ ...base, openrouterKeyProblem: { text: 'this is not an OpenRouter key' } }, healthyHosts))).toEqual(['backend-key:error']);
    expect(ids(settingsHealth({ backend: 'deepseek', settings: { backend: 'deepseek', jiraBaseUrl: 'x' }, deepseek: false, models: [{ provider: 'deepseek', id: 'deepseek-flash' }] }, healthyHosts))).toEqual(['backend-key:error']);
    expect(ids(settingsHealth({ backend: 'deepseek', settings: { backend: 'deepseek', jiraBaseUrl: 'x' }, deepseekKeyProblem: { text: 'wrong key' }, models: [{ provider: 'deepseek', id: 'deepseek-flash' }] }, healthyHosts))).toEqual(['backend-key:error']);
    expect(ids(settingsHealth({ backend: 'copilot', settings: { backend: 'copilot', jiraBaseUrl: 'x' }, copilot: { installed: false, signedIn: false }, models: [{ provider: 'copilot', id: 'gpt-5' }] }, healthyHosts))).toEqual(['backend-copilot:error']);
    expect(ids(settingsHealth({ backend: 'copilot', settings: { backend: 'copilot', jiraBaseUrl: 'x' }, copilot: { installed: true, signedIn: false }, models: [{ provider: 'copilot', id: 'gpt-5' }] }, healthyHosts))).toEqual(['backend-copilot:error']);
    // The deterministic mock provider needs no key, but still needs a model.
    expect(settingsHealth({ ...base, openrouter: false, mock: true }, healthyHosts)).toEqual([]);
  });

  it('flags no usable model, a foreign allowed list, and a default model the backend lacks', () => {
    expect(ids(settingsHealth({ ...base, models: [] }, healthyHosts))).toEqual(['no-model:error']);
    const foreignAllowed = settingsHealth({ ...base, settings: { ...base.settings, allowedModels: { openrouter: ['copilot/gpt-5'] } }, models: [] }, healthyHosts);
    expect(foreignAllowed.find((issue) => issue.id === 'no-model')?.text).toMatch(/allowed list has no model/);
    const missingDefault = settingsHealth({ ...base, settings: { ...base.settings, defaults: { openrouter: { model: 'openrouter/retired/model' } } } }, healthyHosts);
    expect(ids(missingDefault)).toEqual(['default-model-missing:error']);
    const goodDefault = settingsHealth({ ...base, settings: { ...base.settings, defaults: { openrouter: { model: 'openrouter/anthropic/claude-sonnet-5.5' } } } }, healthyHosts);
    expect(goodDefault).toEqual([]);
  });

  it('flags GitHub CLI missing or signed in to no host as errors on the GitHub sub-tab', () => {
    expect(ids(settingsHealth(base, { hosts: [], available: { gh: false, hosts: [] } }))).toEqual(['gh-missing:error']);
    expect(ids(settingsHealth(base, { hosts: ['github.com'], available: { gh: true, hosts: [] } }))).toEqual(['gh-auth:error']);
    expect(settingsHealthFor(settingsHealth(base, { hosts: [], available: { gh: false, hosts: [] } }), { section: 'setup', subTab: 'github' })).toMatchObject({ severity: 'error' });
  });

  it('picks the worst severity for a section and lists all its issues in the tip', () => {
    const issues = settingsHealth({ ...base, openrouter: false, settings: { ...base.settings, jiraBaseUrl: '' } }, { hosts: [], available: { gh: false, hosts: [] } });
    expect(worstSeverity(issues)).toBe('error');
    expect(settingsHealthFor(issues, { section: 'setup' })?.severity).toBe('error');
    expect(settingsHealthFor(issues, { section: 'general' })).toBeNull();
    expect(settingsHealthTip(issues).split('\n')).toHaveLength(issues.length);
  });
});
