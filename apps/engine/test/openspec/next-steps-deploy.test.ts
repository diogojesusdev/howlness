import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChangeDetail, ChangeReport, ChecksReport, Scope } from '@howlness/protocol';
import { changeNextSteps, type NextStepSources } from '../../src/features/openspec/next-steps-gather.js';
import { tempDir } from '../helpers/tmp.js';

// What the next steps make of a repo marked as deploying on push, and the short timeout a pinned step gives GitHub.

const T = (hhmm: string) => Date.parse(`2026-12-17T${hhmm}:00Z`);
const at = (hhmm: string) => new Date(T(hhmm)).toISOString();
const DIR = 'openspec/changes/desk-booking';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

const scope = { id: 'sc-deploy', kind: 'folder', label: 'store', path: 'C:/store', addedAt: '' } as Scope;

const detail = (name = 'desk-booking'): ChangeDetail => ({
  name, title: 'Desk booking', path: `openspec/changes/${name}`, step: 'Apply', label: 'Applying', archived: false, archivedOn: null,
  tasks: { done: 5, total: 5 }, taskList: { path: `${DIR}/tasks.md`, items: [], done: 5, total: 5 },
  artifacts: [
    { id: 'proposal', generates: 'proposal.md', present: true, paths: [`${DIR}/proposal.md`] },
    { id: 'specs', generates: 'specs/**/*.md', present: true, paths: [`${DIR}/specs/desk/spec.md`] },
    { id: 'tasks', generates: 'tasks.md', present: true, paths: [`${DIR}/tasks.md`] },
    { id: 'review', generates: 'review.md', present: true, paths: [`${DIR}/review.md`] },
  ],
  documents: [], deltas: [], review: { verdict: 'APPROVE', changesApplied: null, passed: true }, reviewGate: null, reviewOverride: false,
  actions: [], next: null, sessions: [], activity: [],
} as unknown as ChangeDetail);

const checks = (): ChecksReport => ({ change: 'desk-booking', checks: [], order: [], code: [], queued: [] });

const report = (name = 'desk-booking'): ChangeReport => ({
  change: name,
  repos: [{
    name: 'fixture-app', self: false, host: 'github.com', repo: 'acme/fixture-app', branch: 'change/desk-booking', current: 'change/desk-booking',
    pr: { number: 7, title: 'Desk', url: 'https://github.com/acme/fixture-app/pull/7', state: 'OPEN', draft: false, review: null },
    failingChecks: [], pendingChecks: 0, comments: null,
    local: { changed: 0, unpushed: 0, behind: 0, lastCommitAt: at('11:00') }, flags: [],
  }],
} as unknown as ChangeReport);

/** A change with a K8s env cluster link, one repo whose deploy mode is 'push' by default, linked at 10:00. */
function sources(options: { report?: NextStepSources['report']; deployMode?: 'push' | 'manual' | null } = {}) {
  const root = tempDir('next-steps-deploy-');
  dirs.push(root);
  const envDir = path.join(root, 'env');
  fs.mkdirSync(envDir, { recursive: true });
  fs.writeFileSync(path.join(envDir, 'env.json'), JSON.stringify({
    services: [],
    links: [{ type: 'configmap', from: 'ui', to: 'api', context: 'feature-dev', namespace: 'feature-branch', configmap: 'ui-ft-1', key: 'API_URL', value: 'https://api-ft.test', unlinkValue: 'https://api-dev.test', restart: 'deployment/ui-ft-1' }],
  }));
  const runner = {
    detail: async () => detail(),
    checks: async () => checks(),
    envFolder: () => envDir,
  } as unknown as NextStepSources['runner'];
  const all: NextStepSources = {
    runner,
    report: options.report ?? (async (_scope, _root, change) => report(change)),
    repos: {
      deployTargets: () => [{ kind: 'folder', path: 'C:/code/fixture-app' }],
      resolve: async () => ({ repos: [{ name: 'fixture-app', repo: 'acme/fixture-app', deployMode: options.deployMode === undefined ? 'push' : options.deployMode }] }),
      manualDeploys: () => ({}),
      deployWorkflows: () => ({}),
      setDeployWorkflow: () => undefined as never,
    } as unknown as NextStepSources['repos'],
    clusterLinks: { lastLinkedAt: () => T('10:00') },
  };
  return { root, all };
}

describe('deploying repos in the next steps', () => {
  it('reads the pushed work against the last link and offers the re-link step once CI passes', async () => {
    const { root, all } = sources();
    const steps = await changeNextSteps(all, scope, root, 'desk-booking', { readRepos: true, detail: detail(), checks: checks() });
    expect(steps.reposRead).toBe(true);
    expect(steps.invalidations).toContainEqual(expect.objectContaining({ artifact: 'deploy', repo: 'acme/fixture-app', state: 'stale', since: at('11:00') }));
    expect(steps.candidates[0]).toMatchObject({ label: 'Re-link k8s services', action: { kind: 'openspec_relink_services' } });
  });

  it('leaves a repo with no chosen deploy mode out of the deploy facts and the next steps', async () => {
    const { root, all } = sources({ deployMode: null });
    const steps = await changeNextSteps(all, scope, root, 'desk-booking', { readRepos: true, detail: detail(), checks: checks() });
    expect(steps.reposRead).toBe(true);
    expect(steps.invalidations.some((fact) => fact.artifact === 'deploy')).toBe(false);
    expect(steps.candidates.some((item) => item.action.kind === 'openspec_relink_services' || item.action.kind === 'openspec_mark_deployed')).toBe(false);
  });

  it('asks for a manual deploy and its mark once the repo is set to manual', async () => {
    const { root, all } = sources({ deployMode: 'manual' });
    const steps = await changeNextSteps(all, scope, root, 'desk-booking', { readRepos: true, detail: detail(), checks: checks() });
    expect(steps.invalidations).toContainEqual(expect.objectContaining({ artifact: 'deploy', repo: 'acme/fixture-app', state: 'stale', manual: true }));
    expect(steps.candidates[0]).toMatchObject({ label: 'Mark acme/fixture-app as deployed', action: { kind: 'openspec_mark_deployed' } });
  });

  it('gives up waiting on a slow GitHub read within the pin timeout and answers without the repo facts', async () => {
    // Wide margins both ways: a loaded machine can take a second to answer, and waiting for the read would take six.
    let slowRead: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const { root, all } = sources({ report: () => new Promise((resolve) => { slowRead = setTimeout(() => resolve(report('desk-slow')), 6000); }) });
    const steps = await changeNextSteps(all, scope, root, 'desk-slow', { readRepos: true, reportTimeoutMs: 40, detail: detail('desk-slow'), checks: checks() });
    const elapsed = Date.now() - started;
    clearTimeout(slowRead);
    expect(elapsed).toBeLessThan(3000);
    expect(steps.reposRead).toBe(false);
    expect(steps.invalidations.some((fact) => fact.artifact === 'deploy' || fact.artifact === 'ci')).toBe(false);
  });
});
