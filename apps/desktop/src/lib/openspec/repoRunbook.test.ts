import { describe, expect, it } from 'vitest';
import { envRunControls, linkSubject, MAX_RUNBOOK_IN_PROMPT, regenerateRunbookPrompt, repoRunbookPath, runbookGenerating, runbookSubject } from './repoRunbook';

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

describe('when a service\'s run controls are offered', () => {
  it('only once the env\'s runbook exists and nothing is drafting it', () => {
    expect(envRunControls(true, false)).toBe(true);
    // No runbook yet: the sparkle to draft one, never a Start button for a service nothing has defined.
    expect(envRunControls(false, false)).toBe(false);
    // Being drafted right now: the controls wait for it.
    expect(envRunControls(true, true)).toBe(false);
    expect(envRunControls(false, true)).toBe(false);
  });

  const session = (over: Partial<{ state: string; title: string | null; openspec: { change: string; stage: string; subject?: string } | null }> = {}) => ({
    state: 'running', title: 'Write the Local Env runbook of the repo "acme/specs" for this change: how to…',
    openspec: { change: 'harden-auth', stage: 'Runbook' }, ...over,
  });

  it('finds the running runbook session of this change, this repo and this env', () => {
    const input = { change: 'harden-auth', repo: 'acme/specs', name: 'specs', env: 'local' as const };
    expect(runbookGenerating([session()], input)).toBe(true);
    // The K8S runbook is a different session: the local controls stay.
    expect(runbookGenerating([session()], { ...input, env: 'k8s' })).toBe(false);
    // Another repo, another change, a finished session, another stage: nothing is being written for this one.
    expect(runbookGenerating([session({ title: 'Write the Local Env runbook of the repo "acme/other" for this change' })], input)).toBe(false);
    expect(runbookGenerating([session({ openspec: { change: 'other-change', stage: 'Runbook' } })], input)).toBe(false);
    expect(runbookGenerating([session({ state: 'idle' })], input)).toBe(false);
    expect(runbookGenerating([session({ openspec: { change: 'harden-auth', stage: 'Local env' } })], input)).toBe(false);
    // A session waiting for the user is still the draft in progress.
    expect(runbookGenerating([session({ state: 'needs' })], input)).toBe(true);
    // The tag subject naming the env and the repo matches too ("Local Env · planning-ui").
    const subject = session({ title: 'Runbook', openspec: { change: 'harden-auth', stage: 'Runbook', subject: 'Local Env · planning-ui' } });
    expect(runbookGenerating([subject], { change: 'harden-auth', repo: 'acme/ui', name: 'planning-ui', env: 'local' })).toBe(true);
    // An unnamed runbook session holds the change's controls back: no subject, and a stage title ("Runbook · change").
    const unnamed = session({ title: null, openspec: { change: 'harden-auth', stage: 'Runbook' } });
    expect(runbookGenerating([unnamed], { change: 'harden-auth', repo: 'acme/ui', name: 'planning-ui', env: 'local' })).toBe(true);
    expect(runbookGenerating([unnamed], { change: 'harden-auth', repo: 'acme/ui', name: 'planning-ui', env: 'k8s' })).toBe(true);
    const staged = session({ title: 'Runbook · harden-auth', openspec: { change: 'harden-auth', stage: 'Runbook' } });
    expect(runbookGenerating([staged], { change: 'harden-auth', repo: 'acme/ui', name: 'planning-ui', env: 'local' })).toBe(true);
  });
});

describe('the subject a stage session shows after its tag', () => {
  it('names the environment and the repo of a runbook', () => {
    expect(runbookSubject('local', 'planning-ui')).toBe('Local Env · planning-ui');
    expect(runbookSubject('k8s', 'planning-ui')).toBe('K8S Env · planning-ui');
  });

  it('names the two services a link session links', () => {
    expect(linkSubject('web', 'api')).toBe('web → api');
  });
});
