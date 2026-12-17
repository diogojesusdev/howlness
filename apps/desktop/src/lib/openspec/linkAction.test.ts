import { describe, expect, it } from 'vitest';
import type { LocalEnvLink } from '@howlness/protocol';
import { clusterResultLabel, linkFacts, regenerateLinkPrompt, unlinkSentence } from './linkAction';

const file = (over: Partial<LocalEnvLink> = {}): LocalEnvLink => ({
  id: 3, type: 'file', from: 'ft-ui', to: 'ft-api', setting: 'API_URL', key: 'API_URL',
  value: 'http://localhost:8081', unlinkValue: 'http://localhost:8080', file: '.env.local', repo: 'acme/ui',
  status: 'linked', detail: 'Linked in .env.local', canToggle: true, canUnlink: true, toRemote: false,
  namespace: null, configmap: null, checkedAt: null, auto: false, hasCheck: false, checkFailed: false, ...over,
});

const cluster = (over: Partial<LocalEnvLink> = {}): LocalEnvLink => ({
  ...file(),
  type: 'configmap', file: null, namespace: 'equipment-feature-branch', configmap: 'ui-endpoints-ft-42',
  detail: 'Linked in the cluster',
  cluster: {
    approval: 'rev-1', blocked: null, result: null,
    target: {
      context: 'feature-price-dev', namespace: 'equipment-feature-branch', configmap: 'ui-endpoints-ft-42',
      key: 'API_URL', deployment: 'ui-deployment-ft-42', value: 'https://api-ft-42.test', unlinkValue: 'https://api-dev.test',
    },
  },
  ...over,
});

describe('what pressing Unlink does', () => {
  it('names the value a cluster link writes back and the restart it causes', () => {
    expect(unlinkSentence(cluster())).toBe(
      'Sets equipment-feature-branch/ui-endpoints-ft-42 key API_URL back to http://localhost:8080 and restarts deployment ui-deployment-ft-42.',
    );
  });

  it('names the file write, and asks the user to restart — never claiming a restart the app does not cause', () => {
    const sentence = unlinkSentence(file());
    expect(sentence).toBe('Sets API_URL back to http://localhost:8080 in .env.local. Restart the service so it reads the value again.');
    expect(sentence).not.toMatch(/restarts (the )?deployment/);
    expect(sentence).toMatch(/Restart the service/);
  });
});

describe('the facts a link row shows', () => {
  it('lists the approved cluster target', () => {
    expect(linkFacts(cluster()).map((fact) => fact.term)).toEqual(
      ['Context', 'Namespace', 'ConfigMap', 'Key', 'Deployment', 'Link value', 'Unlink value'],
    );
    expect(linkFacts(cluster()).find((fact) => fact.term === 'Deployment')?.value).toBe('ui-deployment-ft-42');
  });

  it('lists the file and the key a local link writes', () => {
    const facts = linkFacts(file());
    expect(facts.map((fact) => fact.term)).toEqual(['File', 'Key', 'Link value', 'Unlink value']);
    expect(facts.find((fact) => fact.term === 'File')?.value).toBe('.env.local');
  });

  it('leaves the unlink value out when there is nothing to write back', () => {
    expect(linkFacts(file({ unlinkValue: null })).map((fact) => fact.term)).not.toContain('Unlink value');
    // A cluster link writes back the value of its approved target: that one still has something to put back.
    expect(linkFacts(cluster({ unlinkValue: null })).map((fact) => fact.term)).toContain('Unlink value');
  });
});

describe('the drafted link prompt', () => {
  it('asks an agent to record the pair and its setting, and forbids writing the cluster', () => {
    const prompt = regenerateLinkPrompt({ change: 'sprint-42', link: cluster(), envDir: 'C:/data/env/s1', services: ['ft-ui', 'ft-api'] });
    expect(prompt).toContain('Record how ft-ui reaches ft-api in C:/data/env/s1/env.json');
    expect(prompt).toContain('- Key: API_URL');
    expect(prompt).toContain('- Link value: http://localhost:8081');
    expect(prompt).toContain('- Unlink value: http://localhost:8080');
    expect(prompt).toContain('- Cluster target: equipment-feature-branch/ui-endpoints-ft-42 key API_URL, deployment ui-deployment-ft-42');
    expect(prompt).toContain('Do not change anything in the cluster');
    expect(prompt).toContain('Change env.json only');
  });

  it('says for a file link that no service is restarted by the agent', () => {
    const prompt = regenerateLinkPrompt({ change: 'sprint-42', link: file(), envDir: 'C:/data/env/s1', services: [] });
    expect(prompt).toContain('- Write it to: C:/data/env/s1/env.json');
    expect(prompt).toContain('Do not start, stop or restart any service');
    expect(prompt).not.toContain('Cluster target');
  });
});

describe('the label of a cluster result', () => {
  it('marks a rollout verified for a deployment that has since restarted as stale, and as a warning', () => {
    expect(clusterResultLabel({ outcome: 'verified', config: 'linked', rollout: 'ready', message: '', at: '2026-01-01T00:00:00Z' }))
      .toEqual({ text: 'Rollout verified', warn: false });
    expect(clusterResultLabel({ outcome: 'verified', config: 'linked', rollout: 'ready', message: '', at: '2026-01-01T00:00:00Z', stale: true }))
      .toEqual({ text: 'Rollout verified (stale)', warn: true });
    expect(clusterResultLabel({ outcome: 'refused', config: 'unknown', rollout: 'not-started', message: '', at: '2026-01-01T00:00:00Z' }).warn).toBe(true);
  });
});
