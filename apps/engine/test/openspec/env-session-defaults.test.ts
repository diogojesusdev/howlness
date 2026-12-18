import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Scope, SessionSummary } from '@howlness/protocol';
import { EXAMPLE_STAGES } from '../../src/features/openspec/custom.js';
import { ClusterLinks } from '../../src/features/openspec/cluster-links.js';
import { registerEnvRoutes } from '../../src/features/openspec/env-routes.js';
import { readSchema } from '../../src/features/openspec/schema.js';
import { StageRunner, type RunnerDeps } from '../../src/features/openspec/runner.js';
import { OpenSpecState } from '../../src/features/openspec/state.js';
import { tempDir } from '../helpers/tmp.js';
import { copyFixture } from './fixtures.js';

type CreateInput = Parameters<RunnerDeps['sessions']['create']>[0];

// What the user saved for the K8s env stage, globally and for this folder: none of it may reach a linking session.
const STAGE_SETTINGS = { 'K8s env': { model: 'stage/model', thinking: 'xhigh', contextLimit: 123_000, contextTier: 'long_context' as const } };
const SCOPE_SETTINGS = { 'K8s env': { model: 'scope/model', thinking: 'low', contextLimit: 45_000 } };

let root = '';
let stateDir = '';
let scope: Scope;
let created: CreateInput[];
let state: OpenSpecState;
let runner: StageRunner;
let post: (body: unknown) => Promise<{ session: SessionSummary }>;
let services: Array<{ name: string; remote: boolean; port: number; url: string }>;

const link = (extra: Record<string, unknown> = {}) => ({
  type: 'configmap', from: 'web', to: 'api', setting: 'API url', key: 'API_URL', value: 'http://local', unlinkValue: 'http://cluster',
  namespace: 'dev', configmap: 'web-config', restart: 'deploy/web', ...extra,
});

beforeEach(() => {
  root = copyFixture('tdd-store');
  stateDir = tempDir('openspec-state-');
  scope = {
    id: 'scope_test', kind: 'folder', label: 'store', path: root, addedAt: '2026-12-01T00:00:00Z',
    openspec: { root, storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: null },
  };
  created = [];
  services = [
    { name: 'web', remote: false, port: 8081, url: 'http://localhost:8081' },
    { name: 'api', remote: false, port: 8082, url: 'http://localhost:8082' },
  ];
  state = new OpenSpecState({ dir: () => stateDir });
  state.setCustomStages(EXAMPLE_STAGES.filter((stage) => stage.name === 'K8s env'));
  state.setStageSettings(scope.id, SCOPE_SETTINGS);
  const host = {
    summaries: () => [],
    create: async (input: CreateInput) => {
      created.push(input);
      const summary = {
        id: `s${created.length}`, scopeId: scope.id, title: input.title, kind: 'work', state: 'running', createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z', cwd: root, costUsd: 0, tokens: 0, presetId: input.presetId ?? null, openspec: input.openspec,
      } as SessionSummary;
      return { record: {} as never, summary };
    },
  };
  runner = new StageRunner({
    sessions: host as unknown as RunnerDeps['sessions'],
    state,
    settings: {
      get: () => ({
        defaultPresetId: null,
        defaultModel: 'user/default-model',
        defaultThinking: 'medium',
        openspec: { stageSettings: STAGE_SETTINGS, stageDefaults: { normal: { model: 'tier/model', thinking: 'high' } } },
      }),
    } as unknown as RunnerDeps['settings'],
    skills: () => [],
    branch: async () => 'feature/harden-auth',
    envFolder: (scopeId, change) => path.join(stateDir, 'env', scopeId, change),
    reviewFolder: (scopeId, change) => path.join(stateDir, 'reviews', scopeId, change),
  });
  const handlers = new Map<string, (request: { params: Record<string, string>; body: unknown }) => Promise<unknown>>();
  const server = new Proxy({}, {
    get: (_target, method: string) => (route: string, handler: never) => {
      handlers.set(`${method} ${route}`, handler);
      return server;
    },
  });
  registerEnvRoutes(server as never, {
    scopes: { get: () => scope } as never,
    detector: { rootOf: () => root } as never,
    repos: { resolve: async () => ({ change: 'harden-auth', branch: 'feature/harden-auth', repos: [], store: { current: 'main' } }) } as never,
    runner,
    envs: { status: async () => ({ services }) } as never,
    clusterLinks: new ClusterLinks({ settings: () => undefined, dir: () => stateDir }),
    notify: () => undefined,
  });
  const handler = handlers.get('post /api/scopes/:id/openspec/changes/:change/env/session')!;
  post = async (body) => handler({ params: { id: scope.id, change: 'harden-auth' }, body }) as Promise<{ session: SessionSummary }>;
  const env = runner.envFolder(scope.id, 'harden-auth');
  fs.mkdirSync(env, { recursive: true });
  fs.writeFileSync(path.join(env, 'env.json'), JSON.stringify({ services: [], links: [link()] }));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(stateDir, { recursive: true, force: true });
});

describe('linking sessions use the Settings defaults', () => {
  for (const kind of ['link', 'unlink'] as const) {
    it(`${kind}: the old endpoint cannot fall back to a session`, async () => {
      await expect(post({ kind, link: 0, from: 'web', to: 'api' })).rejects.toThrow('Unknown kind');
      expect(created).toHaveLength(0);
    });
  }

  for (const [fromRemote, toRemote] of [[false, false], [false, true], [true, true]] as const) {
    const cluster = fromRemote || toRemote;
    it(`link-services (${fromRemote ? 'cluster' : 'local'} to ${toRemote ? 'cluster' : 'local'}): saved stage choices do not reach the session, and the pair runs as ${cluster ? 'K8s env' : 'Local env'}`, async () => {
      services[0]!.remote = fromRemote;
      services[1]!.remote = toRemote;
      await post({ kind: 'link-services', from: 'web', to: 'api' });
      const input = created[0]!;
      for (const key of ['model', 'thinking', 'contextLimit', 'contextTier'] as const) expect(input).not.toHaveProperty(key);
      // A pair with a cluster service is the K8s env stage's job (and asks for the Kubernetes MCP); two local services
      // only edit a git-ignored settings file and env.json, so they run as the Local env stage.
      expect(input).toMatchObject({ kind: 'work', openspec: { change: 'harden-auth', stage: cluster ? 'K8s env' : 'Local env' } });
      expect(input.mcp).toEqual(cluster ? ['kubernetes'] : undefined);
      expect(input.prompt).toContain(fromRemote ? 'Both run in the cluster' : 'file setting');
      expect(input.prompt).toContain('env.json already has a link for this pair');
    });
  }

  it('starts a local-to-local link as a Local env session even when the K8s env stage is off', async () => {
    // No custom copy of the stage here: the shipped switches decide (the custom one in beforeEach would replace the shipped one).
    state.setCustomStages([]);
    state.setShipped('K8s env', false);
    await post({ kind: 'link-services', from: 'web', to: 'api' });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ openspec: { change: 'harden-auth', stage: 'Local env' } });
    expect(created[0]!.mcp).toBeUndefined();
  });

  it('refuses a local-to-local link when the Local env stage is off, naming that stage and where to turn it on', async () => {
    state.setShipped('Local env', false);
    await expect(post({ kind: 'link-services', from: 'web', to: 'api' })).rejects.toThrow('The Local env stage is off: turn it on in Settings → OpenSpec → Optional stages.');
    expect(created).toHaveLength(0);
  });

  it('still needs the K8s env stage for a pair with a cluster service, naming it in the refusal', async () => {
    state.setCustomStages([]);
    services[1]!.remote = true;
    state.setShipped('K8s env', false);
    await expect(post({ kind: 'link-services', from: 'web', to: 'api' })).rejects.toThrow('The K8s env stage is off: turn it on in Settings → OpenSpec → Optional stages.');
    expect(created).toHaveLength(0);
    // Discovery and refresh are K8s env jobs too: the same refusal names the same stage.
    await expect(post({ kind: 'find' })).rejects.toThrow('The K8s env stage is off: turn it on in Settings → OpenSpec → Optional stages.');
    await expect(post({ kind: 'refresh' })).rejects.toThrow('The K8s env stage is off: turn it on in Settings → OpenSpec → Optional stages.');
    expect(created).toHaveLength(0);
  });

  it('deployment discovery still uses the stage settings', async () => {
    await post({ kind: 'find' });
    expect(created[0]).toMatchObject({ model: 'scope/model', thinking: 'low', contextLimit: 45_000 });
  });

  it('refreshing cluster settings still uses the stage settings', async () => {
    await post({ kind: 'refresh' });
    expect(created[0]).toMatchObject({ model: 'scope/model', thinking: 'low', contextLimit: 45_000 });
  });

  it('a plain stage start is untouched, and userDefaults alone drops the choices', async () => {
    await runner.start(scope, root, readSchema(root), 'harden-auth', 'K8s env');
    expect(created[0]).toMatchObject({ model: 'scope/model', thinking: 'low', contextLimit: 45_000 });
    await runner.start(scope, root, readSchema(root), 'harden-auth', 'K8s env', { userDefaults: true, model: 'x/y', thinking: 'low', contextLimit: 1000 });
    for (const key of ['model', 'thinking', 'contextLimit', 'contextTier'] as const) expect(created[1]).not.toHaveProperty(key);
  });
});
