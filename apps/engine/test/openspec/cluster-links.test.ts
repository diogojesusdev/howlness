import fs from 'node:fs';
import type { CliToolMode, LocalEnvLink } from '@howlness/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanManifest, type ManifestLink } from '../../src/env/localenv.js';
import type { ExecResult } from '../../src/exec.js';
import { ClusterLinks, type ClusterLinkSource } from '../../src/features/openspec/cluster-links.js';
import { featureKube } from '../../src/features/openspec/feature-kube.js';
import { tempDir } from '../helpers/tmp.js';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

const context = 'feature-price-dev';
const namespace = 'equipment-feature-branch';
const map = 'ui-endpoints-ft-42';
const workload = 'ui-deployment-ft-42';
const key = 'API_URL';
const linked = 'https://api-ft-42.test';
const unlinked = 'https://api-dev.test';
const marker = 'howlness.dev/feature-link-operation';
const ok = (data: unknown): ExecResult => ({ code: 0, stdout: JSON.stringify(data), stderr: '' });
const failure = (stderr: string): ExecResult => ({ code: 1, stdout: '', stderr });

function fixture(options: { declaredContext?: string; value?: string } = {}) {
  const dir = tempDir('cluster-links-');
  dirs.push(dir);
  const fixtureLink = cleanManifest({
    services: [],
    links: [{
      from: 'ft-ui', to: 'ft-api', type: 'configmap', context: options.declaredContext, namespace, configmap: map, key,
      value: linked, unlinkValue: unlinked, restart: `deployment/${workload}`,
      approved: true, check: 'untrusted-script.ps1',
    }],
  }).links[0]!;
  let entry: ManifestLink | null = fixtureLink;
  const source: ClusterLinkSource = { scopeId: 'test', change: 'sprint-42', branch: 'feature/SPRINT-42-routing', read: async () => entry };
  let now = 1_000_000;
  let mode: CliToolMode = 'read-write';
  let allowed = [context, 'prod'];
  let identity = 'dev-api';
  let configUid = 'cm-uid';
  let revision = 1;
  let deploymentRevision = 1;
  let generation = 1;
  let operation: string | undefined;
  let allowedByCluster = true;
  let ambiguous = false;
  let patchConflict = false;
  let moveBeforeRollback = false;
  let rollout = 'ready';
  const nextRollouts: Array<'ready' | 'failed' | 'pending' | 'denied' | 'superseded'> = [];
  const data = { [key]: options.value ?? unlinked, unrelated: 'keep' };
  const writes: Array<{ resource: string; ops: Array<{ op: string; path: string; value: unknown }> }> = [];
  const meta = (name: string, uid: string, rv: number) => ({ name, namespace, uid, resourceVersion: String(rv) });
  const config = () => ok({ metadata: meta(map, configUid, revision), data });
  const deployment = () => ok({
    metadata: { ...meta(workload, 'deployment-uid', deploymentRevision), generation },
    spec: {
      replicas: 1, progressDeadlineSeconds: 30,
      template: {
        metadata: { annotations: { unrelated: 'keep', ...(operation ? { [marker]: operation } : {}) } },
        spec: { containers: [{
          envFrom: [{ configMapRef: { name: 'first-config' } }, { configMapRef: { name: map } },
            ...(ambiguous ? [{ secretRef: { name: 'later' } }] : [])],
        }] },
      },
    },
    status: rollout === 'ready' ? { observedGeneration: generation, replicas: 1, updatedReplicas: 1, readyReplicas: 1, availableReplicas: 1 }
      : rollout === 'failed' ? { observedGeneration: generation, conditions: [{ type: 'Progressing', status: 'False', reason: 'ProgressDeadlineExceeded', lastUpdateTime: String(generation) }] }
        : { observedGeneration: generation - 1, replicas: 1, readyReplicas: 1 },
  });
  const run = vi.fn(async (args: string[]): Promise<ExecResult> => {
    expect(args.slice(0, 5)).toEqual(['--context', context, '--namespace', namespace, '--request-timeout=10s']);
    const [verb, resource, name] = args.slice(5);
    if (verb === 'config') return ok({
      contexts: [{ name: context, context: { cluster: 'feature-dev', user: 'test-operator' } }],
      clusters: [{ name: 'feature-dev', cluster: { server: `https://${identity}.test` } }],
    });
    if (verb === 'auth') {
      if (moveBeforeRollback && rollout === 'failed') { revision += 1; moveBeforeRollback = false; }
      return allowedByCluster ? { code: 0, stdout: 'yes\n', stderr: '' } : failure('forbidden');
    }
    if (verb === 'get' && resource === 'configmap' && name === map) return config();
    if (verb === 'get' && resource === 'deployment' && name === workload) {
      if (rollout === 'denied') return failure('forbidden');
      if (rollout === 'superseded') { generation += 1; return deployment(); }
      return deployment();
    }
    if (verb === 'patch' && (resource === 'configmap' || resource === 'deployment')) {
      const ops = JSON.parse(args[args.indexOf('-p') + 1]!) as Array<{ op: string; path: string; value: unknown }>;
      if (resource === 'configmap') {
        expect(name).toBe(map);
        if (patchConflict) { revision += 1; patchConflict = false; }
        if (ops[1]?.value !== String(revision)) return failure('jsonpatch test operation failed');
        expect(ops.slice(0, 3)).toEqual([
          { op: 'test', path: '/metadata/uid', value: configUid },
          { op: 'test', path: '/metadata/resourceVersion', value: String(revision) },
          { op: 'test', path: `/data/${key}`, value: data[key] },
        ]);
        expect(ops[3]).toMatchObject({ op: 'replace', path: `/data/${key}` });
        data[key] = String(ops[3]?.value);
        revision += 1;
        writes.push({ resource, ops });
        return config();
      }
      expect(name).toBe(workload);
      expect(ops.slice(0, 2)).toEqual([
        { op: 'test', path: '/metadata/uid', value: 'deployment-uid' },
        { op: 'test', path: '/metadata/resourceVersion', value: String(deploymentRevision) },
      ]);
      expect(ops[2]).toMatchObject({ op: 'add', path: '/spec/template/metadata/annotations/howlness.dev~1feature-link-operation' });
      operation = String(ops[2]?.value);
      generation += 1;
      deploymentRevision += 1;
      rollout = 'pending';
      const started = deployment();
      rollout = nextRollouts.shift() ?? 'ready';
      writes.push({ resource, ops });
      return started;
    }
    throw new Error('Unexpected kubectl invocation');
  });
  const create = () => new ClusterLinks({
    settings: () => ({ kubectl: { mode } }), dir: () => dir, kube: featureKube(run), allowed: async () => allowed,
    now: () => now, wait: async (ms) => { now += ms + 20_000; },
  });
  const manager = create();
  const approval = (owner = manager) => {
    const row = { id: 0, type: 'configmap', from: 'ft-ui', to: 'ft-api' } as LocalEnvLink;
    owner.attach('test', 'sprint-42', source.branch, [row], entry ? [entry] : [], false);
    return row.cluster?.approval ?? null;
  };
  const approve = async () => {
    const reviewed = await manager.review(source, context);
    await manager.approve(source, reviewed.confirmation);
    return approval()!;
  };
  return { manager, create, source, approve, approval, run, writes, data, nextRollouts,
    setMode: (next: CliToolMode) => { mode = next; },
    setAllowed: (next: string[]) => { allowed = next; },
    deny: () => { allowedByCluster = false; },
    rebind: () => { identity = 'other-dev-api'; },
    replaceConfig: () => { configUid = 'replacement-uid'; },
    modifyProposal: () => { entry = { ...fixtureLink, unlinkValue: 'https://different-dev.test' }; },
    ambiguous: () => { ambiguous = true; },
    conflict: () => { patchConflict = true; },
    raceRollback: () => { moveBeforeRollback = true; },
    restartByHand: () => { generation += 1; deploymentRevision += 1; },
    manifest: () => entry,
  };
}

describe('operator-approved Feature env links', () => {
  it('reuses a legacy target only after explicit context selection and one-time approval', async () => {
    const f = fixture();
    expect(await f.manager.contexts(f.source)).toEqual([context]);
    expect((await f.manager.act(f.source, 'true', 'link')).outcome).toBe('refused');
    const review = await f.manager.review(f.source, context);
    expect(review.target).toEqual({ context, namespace, configmap: map, key, deployment: workload, value: linked, unlinkValue: unlinked });
    expect(f.approval()).toBeNull();
    await expect(f.manager.approve(f.source, 'forged')).rejects.toThrow('review changed or expired');
    expect((await f.manager.approve(f.source, review.confirmation)).config).toBe('unlinked');
    await expect(f.manager.approve(f.source, review.confirmation)).rejects.toThrow('review changed or expired');
    expect(f.approval(f.create())).toBeTruthy();
    expect(f.writes).toHaveLength(0);
  });

  it('verifies both directions, preserves other keys, refuses replay and skips an already set value', async () => {
    const f = fixture({ declaredContext: context });
    const first = await f.approve();
    expect(await f.manager.act(f.source, first, 'link')).toMatchObject({ outcome: 'verified', config: 'linked', rollout: 'ready' });
    expect(await f.manager.act(f.source, first, 'unlink')).toMatchObject({ outcome: 'refused' });
    expect(await f.manager.act(f.source, f.approval()!, 'link')).toMatchObject({ outcome: 'no-op' });
    expect(await f.manager.act(f.source, f.approval()!, 'unlink')).toMatchObject({ outcome: 'verified', config: 'unlinked', rollout: 'ready' });
    expect(f.data).toEqual({ [key]: unlinked, unrelated: 'keep' });
    expect(f.writes.map(({ resource }) => resource)).toEqual(['configmap', 'deployment', 'configmap', 'deployment']);
  });

  it('remembers when a cluster link was last set, for the deploy rule', async () => {
    const f = fixture({ declaredContext: context });
    expect(f.manager.lastLinkedAt('test', 'sprint-42')).toBeNull();
    const approval = await f.approve();
    // Approving reads the target but links nothing yet.
    expect(f.manager.lastLinkedAt('test', 'sprint-42')).toBeNull();
    expect(await f.manager.act(f.source, approval, 'link')).toMatchObject({ config: 'linked' });
    const linkedAt = f.manager.lastLinkedAt('test', 'sprint-42');
    expect(linkedAt).toBe(1_000_000);
    // Unlinking does not move the time the links were last set; the deploy rule sees the old link time.
    expect(await f.manager.act(f.source, f.approval()!, 'unlink')).toMatchObject({ config: 'unlinked' });
    expect(f.manager.lastLinkedAt('test', 'sprint-42')).toBe(linkedAt);
  });

  it.each([
    ['disabled policy', (f: ReturnType<typeof fixture>) => f.setMode('disabled')],
    ['read-only policy', (f: ReturnType<typeof fixture>) => f.setMode('read-only')],
    ['context no longer allowed', (f: ReturnType<typeof fixture>) => f.setAllowed([])],
    ['Kubernetes RBAC denied', (f: ReturnType<typeof fixture>) => f.deny()],
    ['context rebound', (f: ReturnType<typeof fixture>) => f.rebind()],
    ['resource replaced', (f: ReturnType<typeof fixture>) => f.replaceConfig()],
    ['proposal changed', (f: ReturnType<typeof fixture>) => f.modifyProposal()],
    ['consumer can be overridden', (f: ReturnType<typeof fixture>) => f.ambiguous()],
    ['third config value', (f: ReturnType<typeof fixture>) => { f.data[key] = 'https://third.test'; }],
    ['conditional write lost the race', (f: ReturnType<typeof fixture>) => f.conflict()],
  ])('refuses %s without mutating either resource', async (_name, change) => {
    const f = fixture();
    const approval = await f.approve();
    change(f);
    expect((await f.manager.act(f.source, approval, 'link')).outcome).toBe('refused');
    expect(f.writes).toHaveLength(0);
  });

  it('says a verified rollout is stale once the deployment has restarted since', async () => {
    const f = fixture({ declaredContext: context });
    const verified = await f.manager.act(f.source, await f.approve(), 'link');
    expect(verified).toMatchObject({ outcome: 'verified', rollout: 'ready' });
    expect(verified.verified?.generation).toBe(2);
    // Nothing moved on: the read says the ConfigMap is checked, not that a rollout went stale.
    expect((await f.manager.act(f.source, f.approval()!, 'read')).stale).toBeUndefined();
    // The user restarts the deployment again by hand: its generation moves past the one that was verified.
    f.restartByHand();
    const read = await f.manager.act(f.source, f.approval()!, 'read');
    expect(read).toMatchObject({ outcome: 'verified', stale: true, config: 'linked' });
    expect(read.message).toContain('the deployment has restarted since (generation 2 → 3)');
    expect(read.message).toContain('The ConfigMap value is unchanged.');
    // And the row keeps saying it, from the saved approval rather than only from that one read.
    const row = { id: 0, type: 'configmap', from: 'ft-ui', to: 'ft-api' } as LocalEnvLink;
    f.manager.attach('test', 'sprint-42', f.source.branch, [row], [f.manifest()!], false);
    expect(row.cluster?.result?.stale).toBe(true);
    expect(row.cluster?.target?.deployment).toBe(workload);
  }, 20_000);

  it('rolls back to the actual prior value after a matching rollout fails', async () => {
    const f = fixture({ value: linked });
    f.nextRollouts.push('failed', 'ready');
    expect(await f.manager.act(f.source, await f.approve(), 'unlink')).toMatchObject({ outcome: 'rolled-back', config: 'linked', rollout: 'ready' });
    expect(f.data[key]).toBe(linked);
    expect(f.writes.map(({ resource }) => resource)).toEqual(['configmap', 'deployment', 'configmap', 'deployment']);
  });

  it.each(['pending', 'denied', 'superseded'] as const)('does not roll back an unresolved %s rollout', async (state) => {
    const f = fixture();
    f.nextRollouts.push(state);
    expect(await f.manager.act(f.source, await f.approve(), 'link')).toMatchObject({ outcome: 'unresolved' });
    expect(f.writes.map(({ resource }) => resource)).toEqual(['configmap', 'deployment']);
  });

  it('does not roll back a confirmed failure after another writer superseded the config revision', async () => {
    const f = fixture();
    f.nextRollouts.push('failed');
    f.raceRollback();
    expect(await f.manager.act(f.source, await f.approve(), 'link')).toMatchObject({ outcome: 'unresolved', rollout: 'failed' });
    expect(f.writes.map(({ resource }) => resource)).toEqual(['configmap', 'deployment']);
    expect(f.approval()).toBeNull();
  });
});
