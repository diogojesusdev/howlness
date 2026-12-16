import { describe, expect, it } from 'vitest';
import { MAX_RUNBOOK_IN_PROMPT, regenerateRunbookPrompt, repoRunbookPath } from './repoRunbook';

describe('repoRunbookPath', () => {
  it('is runbooks/<sanitized repo>.<env>.md', () => {
    expect(repoRunbookPath('acme/api', 'local')).toBe('runbooks/acme-api.local.md');
    expect(repoRunbookPath('acme/api', 'k8s')).toBe('runbooks/acme-api.k8s.md');
  });
});

describe('regenerateRunbookPrompt', () => {
  const base = { env: 'local' as const, repo: 'acme/api', worktree: 'C:/w/api', envDir: 'C:/env/', services: ['api', 'db'], current: '# api\nrun it' };

  it('names the repo, checkout, env folder, target file and the current runbook', () => {
    const prompt = regenerateRunbookPrompt(base);
    expect(prompt).toContain('acme/api');
    expect(prompt).toContain('C:/w/api');
    expect(prompt).toContain('Write the runbook to: C:/env/runbooks/acme-api.local.md');
    expect(prompt).toContain('api, db');
    expect(prompt).toContain('# api\nrun it');
  });

  it('also asks for the repo\'s services in env.json, which is what gives the Code row its Start button', () => {
    const prompt = regenerateRunbookPrompt(base);
    expect(prompt).toContain("into: C:/env/env.json");
    expect(prompt).toContain('keep every other repo\'s services and links');
    expect(prompt).toContain('"start":{"command"');
  });

  it('says so when there is no runbook yet', () => {
    expect(regenerateRunbookPrompt({ ...base, worktree: null, services: [], current: '  ' })).toContain('There is no runbook for this repo yet.');
  });

  it('asks the K8S one to read the cluster, write only its own file and leave the Local Env runbook alone', () => {
    const prompt = regenerateRunbookPrompt({ ...base, env: 'k8s' });
    expect(prompt).toContain('K8S Env runbook of the repo "acme/api"');
    expect(prompt).toContain('Write the runbook to: C:/env/runbooks/acme-api.k8s.md');
    expect(prompt).toContain('Kubernetes MCP');
    expect(prompt).toContain('change nothing in the cluster');
    expect(prompt).toContain('The Local Env runbook stays as it is');
    expect(prompt).not.toContain('"start":{"command"');
    expect(regenerateRunbookPrompt({ ...base, env: 'k8s', current: '' })).toContain('There is no K8S Env runbook for this repo yet.');
  });

  it('caps the current runbook', () => {
    const prompt = regenerateRunbookPrompt({ ...base, current: 'x'.repeat(MAX_RUNBOOK_IN_PROMPT + 500) });
    expect(prompt).toContain('x'.repeat(MAX_RUNBOOK_IN_PROMPT));
    expect(prompt).not.toContain('x'.repeat(MAX_RUNBOOK_IN_PROMPT + 1));
    expect(prompt).toContain('(cut');
  });
});
