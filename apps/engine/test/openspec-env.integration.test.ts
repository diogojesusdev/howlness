import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChangeReviews, ChangeReviewText, FeatureLinkResult, LocalEnvActionResult, LocalEnvStatus, Scope, SessionSummary } from '@howlness/protocol';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';
import { copyFixture } from './openspec/fixtures.js';
import { removeTempDir } from './helpers/tmp.js';

/**
 * Phase 5.2/5.3/5.5 on a booted engine with the mock model: the Local env
 * stage hears its env folder and the change's code repos; the env route
 * reports a service env.json describes (a tiny local Node server) running
 * after Start and stopped after Stop; Code review writes into the change's
 * review folder, which the reviews route lists and reads; and the K8s env
 * stage is the only one whose session asks for the Kubernetes MCP server.
 */
let harness: Harness;
let store = '';
let scope: Scope;
let envDir = '';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const base = () => `/api/scopes/${scope.id}/openspec`;
const env = () => harness.api<LocalEnvStatus>('GET', `${base()}/changes/harden-auth/env`);

/** Ends the fake service if a test failed half-way (it runs detached from the engine). */
function killService(): void {
  const pidFile = path.join(envDir, 'server.pid');
  if (!envDir || !fs.existsSync(pidFile)) return;
  try {
    process.kill(Number(fs.readFileSync(pidFile, 'utf8')));
  } catch {
    // already gone
  }
}

describe('OpenSpec local env, review documents and per-stage MCP (engine)', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort());
    store = copyFixture('tdd-store');
    scope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: store });
    // The code stages need a repo picked for the change: this store's own folder is its target here.
    await harness.api('PUT', `/api/scopes/${scope.id}/openspec/changes/harden-auth/repos`, { repos: [{ kind: 'folder', path: store }] });
    envDir = path.join(harness.dataDir, 'openspec', 'env', scope.id, 'harden-auth');
    // Both env stages ship with howlness, on by default: nothing to switch on.
  }, 90_000);

  afterAll(async () => {
    killService();
    await harness?.stop();
    if (store) removeTempDir(store);
  });

  it('starts the Local env stage with its env folder and the change\'s code repos, without the Kubernetes MCP', async () => {
    const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/harden-auth/stages/Local env`, {});
    expect(session).toMatchObject({ openspec: { change: 'harden-auth', stage: 'Local env' } });
    expect(session.mcp).toBeUndefined();
    const prompt = await waitForItem(harness, session.id, (item) => item.kind === 'user');
    expect(prompt.text).toContain(`${envDir}/runbooks/<repo>.local.md`);
    expect(prompt.text).not.toContain('Save RUNBOOK.md');
    expect(prompt.text).toContain(`Also save env.json in ${envDir}`);
    expect(prompt.text).toMatch(/The code is in .+: run the services from there/);
    expect(prompt.text).not.toMatch(/\{(env folder|target repos)\}/);
    expect(fs.statSync(envDir).isDirectory()).toBe(true);
  }, 120_000);

  it('reports a service env.json describes as running after Start, and stopped after Stop', async () => {
    const port = await freePort();
    fs.mkdirSync(envDir, { recursive: true });
    fs.writeFileSync(path.join(envDir, 'server.cjs'), [
      "const fs = require('node:fs');",
      "fs.writeFileSync('server.pid', String(process.pid));",
      `require('node:http').createServer((req, res) => res.end('ok')).listen(${port}, '127.0.0.1', () => console.log('listening'));`,
    ].join('\n'));
    fs.writeFileSync(path.join(envDir, 'stop.cjs'), "process.kill(Number(require('node:fs').readFileSync('server.pid', 'utf8')));\n");
    const node = `"${process.execPath}"`;
    fs.writeFileSync(path.join(envDir, 'env.json'), JSON.stringify({
      services: [{
        name: 'api', repo: 'acme/api', port, health: `http://127.0.0.1:${port}/health`,
        start: { command: `${node} server.cjs` }, stop: { command: `${node} stop.cjs` },
      }],
      links: [{ from: 'ui', to: 'api', file: 'ui.env', key: 'API_URL', value: `http://localhost:${port}`, unlinkValue: 'https://dev.example' }],
    }));

    const before = await env();
    expect(before).toMatchObject({ change: 'harden-auth', dir: envDir, manifest: true, runbook: false });
    expect(before.services[0]).toMatchObject({ name: 'api', status: 'stopped', canStart: true, canStop: true, stopsByPort: false });

    const startCommand = `${node} server.cjs`;
    await expect(harness.api('POST', `${base()}/changes/harden-auth/env`, { action: 'start', service: 'api' })).rejects.toThrow(/409: env.json changed/);
    await expect(harness.api('POST', `${base()}/changes/harden-auth/env`, { action: 'start', service: 'api', confirm: 'echo other' })).rejects.toThrow(/409: env.json changed/);
    expect(before.services[0]).toMatchObject({ startCommand, stopCommand: `${node} stop.cjs` });
    const started = await harness.api<LocalEnvActionResult>('POST', `${base()}/changes/harden-auth/env`, { action: 'start', service: 'api', confirm: startCommand });
    expect(started.status.services[0]!.status).toMatch(/starting|running/);
    await harness.waitFor(async () => ((await env()).services[0]!.status === 'running' ? true : null), 60_000);
    expect(fs.readFileSync(path.join(envDir, 'api.log'), 'utf8')).toContain('listening');
    await expect(harness.api('POST', `${base()}/changes/harden-auth/env`, { action: 'start', service: 'api', confirm: startCommand })).rejects.toThrow(/409: api already runs/);

    const linked = await harness.api<LocalEnvActionResult>('POST', `${base()}/changes/harden-auth/env`, { action: 'link', link: 0, from: 'ui', to: 'api' });
    expect(linked).toMatchObject({ restart: 'ui' });
    expect(linked.status.links[0]).toMatchObject({ status: 'linked', canToggle: true });

    await harness.api<LocalEnvActionResult>('POST', `${base()}/changes/harden-auth/env`, { action: 'stop', service: 'api', confirm: `${node} stop.cjs` });
    await harness.waitFor(async () => ((await env()).services[0]!.status === 'stopped' ? true : null), 30_000);
  }, 150_000);

  it('keeps one runbook per repo and environment: create, list in the status, etag conflicts, size cap, safe names', async () => {
    const url = (repo: string, kind = 'local') => `${base()}/changes/harden-auth/env/runbooks/${encodeURIComponent(repo)}?env=${kind}`;
    fs.rmSync(path.join(envDir, 'runbooks'), { recursive: true, force: true });
    expect(await env()).toMatchObject({ runbooks: [], k8sRunbooks: [] });
    await expect(harness.api('GET', url('api'))).rejects.toThrow(/404/);

    // No etag: the first save creates the file (and its folder), named after the sanitized repo.
    const created = await harness.api<{ etag: string }>('PUT', url('acme/api'), { text: '# api\n' });
    expect(fs.readFileSync(path.join(envDir, 'runbooks', 'acme-api.local.md'), 'utf8')).toBe('# api\n');
    const read = await harness.api<{ text: string; etag: string; path: string }>('GET', url('acme/api'));
    expect(read).toMatchObject({ text: '# api\n', etag: created.etag });
    expect(await env()).toMatchObject({ runbooks: ['acme-api'], k8sRunbooks: [] });

    // The K8s env runbook of the same repo is its own file: neither overwrites or lists as the other.
    await expect(harness.api('GET', url('acme/api', 'k8s'))).rejects.toThrow(/404/);
    await harness.api('PUT', url('acme/api', 'k8s'), { text: '# in the cluster\n' });
    expect(fs.readFileSync(path.join(envDir, 'runbooks', 'acme-api.k8s.md'), 'utf8')).toBe('# in the cluster\n');
    expect(fs.readFileSync(path.join(envDir, 'runbooks', 'acme-api.local.md'), 'utf8')).toBe('# api\n');
    expect(await env()).toMatchObject({ runbooks: ['acme-api'], k8sRunbooks: ['acme-api'] });
    await expect(harness.api('GET', url('acme/api', 'prod'))).rejects.toThrow(/400/);

    // The editor's etag must still match; force overwrites.
    fs.writeFileSync(path.join(envDir, 'runbooks', 'acme-api.local.md'), '# agent wrote this\n');
    await expect(harness.api('PUT', url('acme/api'), { text: 'mine', etag: created.etag })).rejects.toThrow(/409/);
    await harness.api('PUT', url('acme/api'), { text: 'mine', etag: created.etag, force: true });
    expect(fs.readFileSync(path.join(envDir, 'runbooks', 'acme-api.local.md'), 'utf8')).toBe('mine');
    await expect(harness.api('PUT', url('acme/api'), { text: 'x'.repeat(512 * 1024 + 1) })).rejects.toThrow(/413/);

    // A name that could leave the folder is reduced to a plain file name, or refused.
    await harness.api('PUT', url('..%2F..%2Fevil'), { text: 'x' }).catch(() => undefined);
    await expect(harness.api('PUT', url('...'), { text: 'x' })).rejects.toThrow(/400/);
    expect(fs.existsSync(path.join(envDir, '..', 'evil.md'))).toBe(false);
    expect(fs.readdirSync(path.join(envDir, 'runbooks')).every((name) => /^[A-Za-z0-9._-]+\.(local|k8s)\.md$/.test(name))).toBe(true);

    // The change-level RUNBOOK.md still works as before, next to the per-repo ones.
    fs.writeFileSync(path.join(envDir, 'RUNBOOK.md'), '# shared\n');
    expect(await env()).toMatchObject({ runbook: true });
    expect((await harness.api<{ text: string }>('GET', `${base()}/changes/harden-auth/env/runbook`)).text).toBe('# shared\n');
    fs.rmSync(path.join(envDir, 'RUNBOOK.md'));
  }, 60_000);

  it('reads and saves the change\'s env.json as text, with the runbook\'s etag rules and the app\'s own validation', async () => {
    const url = `${base()}/changes/harden-auth/env/manifest`;
    const file = path.join(envDir, 'env.json');
    // Its own env.json, so the test does not depend on the order the others run in.
    fs.mkdirSync(envDir, { recursive: true });
    const before = JSON.stringify({ services: [{ name: 'api', repo: 'acme/specs', port: 8081 }], links: [] }, null, 2);
    fs.writeFileSync(file, before);
    const read = await harness.api<{ text: string; etag: string; path: string }>('GET', url);
    expect(read).toMatchObject({ text: before, path: file });
    expect(read.etag).toBeTruthy();

    // A malformed file is refused with the reader's reason, and what is on disk stays as it was.
    await expect(harness.api('PUT', url, { text: '{"services": [}', etag: read.etag })).rejects.toThrow(/400/);
    await expect(harness.api('PUT', url, { text: '{"services": [}', etag: read.etag })).rejects.toThrow(/env\.json is not valid/);
    await expect(harness.api('PUT', url, { text: '{"services": "nope"}', etag: read.etag })).rejects.toThrow(/400/);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);

    // A save with the current etag writes the text, returns its new etag, and the status reads the saved services.
    const next = JSON.stringify({ ...JSON.parse(before), services: [...JSON.parse(before).services.filter((service: { name: string }) => service.name === 'api'), { name: 'added', port: 8123 }] }, null, 2);
    const saved = await harness.api<{ etag: string }>('PUT', url, { text: next, etag: read.etag });
    expect(saved.etag).not.toBe(read.etag);
    expect(fs.readFileSync(file, 'utf8')).toBe(next);
    expect((await env()).services.map((service) => service.name)).toContain('added');

    // Someone else wrote it meanwhile: a stale etag is a 409, force overwrites.
    fs.writeFileSync(file, before);
    await expect(harness.api('PUT', url, { text: next, etag: saved.etag })).rejects.toThrow(/409/);
    await harness.api('PUT', url, { text: next, etag: saved.etag, force: true });
    expect(fs.readFileSync(file, 'utf8')).toBe(next);

    // Missing (no env.json yet) and too large are told apart from a conflict.
    fs.rmSync(file);
    await expect(harness.api('GET', url)).rejects.toThrow(/404/);
    await expect(harness.api('PUT', url, { text: next, etag: saved.etag })).rejects.toThrow(/404/);
    await harness.api('PUT', url, { text: next });
    await expect(harness.api('PUT', url, { text: `{"pad":"${'x'.repeat(512 * 1024)}"}`, etag: saved.etag, force: true })).rejects.toThrow(/413/);
    fs.writeFileSync(file, before);
  }, 60_000);

  it('Code review runs in a Checks session; the reviews route lists and reads the change\'s review folder', async () => {
    // A check stage starts a Checks session (ADR-0090), whose run writes the combined report into the review folder.
    const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/harden-auth/stages/Code review`, {});
    expect(session).toMatchObject({ openspec: { change: 'harden-auth', stage: 'Checks', checks: ['Code review'] } });
    const folder = path.join(harness.dataDir, 'openspec', 'reviews', scope.id, 'harden-auth');
    const prompt = await waitForItem(harness, session.id, (item) => item.kind === 'user');
    expect(prompt.text).toContain('Call run_checks once with checks ["code-review"] and change "harden-auth"');
    fs.mkdirSync(folder, { recursive: true });
    expect((await harness.api<ChangeReviews>('GET', `${base()}/changes/harden-auth/reviews`)).reviews).toEqual([]);

    fs.writeFileSync(path.join(folder, 'store.md'), '# Review\n\nVERDICT: APPROVE\n');
    const listed = await harness.api<ChangeReviews>('GET', `${base()}/changes/harden-auth/reviews`);
    expect(listed).toMatchObject({ change: 'harden-auth', folder });
    expect(listed.reviews.map((review) => [review.name, review.repo, review.stale])).toEqual([['store.md', 'store', false]]);
    const text = await harness.api<ChangeReviewText>('GET', `${base()}/changes/harden-auth/reviews/store.md`);
    expect(text.text).toContain('VERDICT: APPROVE');
    await expect(harness.api('GET', `${base()}/changes/harden-auth/reviews/..%2Fsecret.md`)).rejects.toThrow(/400/);
  }, 120_000);

  it('attaches the Kubernetes MCP only to the K8s env stage session', async () => {
    const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/harden-auth/stages/K8s env`, {});
    expect(session).toMatchObject({ openspec: { change: 'harden-auth', stage: 'K8s env' }, mcp: ['kubernetes'] });
    const prompt = await waitForItem(harness, session.id, (item) => item.kind === 'user');
    expect(prompt.text).toContain(`${envDir}/env.json`);
    const { sessions } = await harness.api<{ sessions: SessionSummary[] }>('GET', '/api/state');
    const asking = sessions.filter((item) => item.scopeId === scope.id && item.mcp?.includes('kubernetes')).map((item) => item.openspec?.stage);
    expect(asking).toEqual(['K8s env']);
  }, 120_000);

  it('requires app authentication and operator approval, not a manifest flag or an agent fallback', async () => {
    const url = `${base()}/changes/harden-auth/env/cluster-link`;
    const ref = { link: 0, from: 'ui', to: 'api' };
    fs.writeFileSync(path.join(envDir, 'env.json'), JSON.stringify({
      services: [],
      links: [{ type: 'configmap', from: 'ui', to: 'api', context: 'feature-test', namespace: 'feature-test', configmap: 'ui-harden-auth',
        restart: 'deployment/ui-harden-auth', key: 'API', value: 'https://feature.test', unlinkValue: 'https://shared.test', approved: true }],
    }));
    expect((await fetch(`${harness.base}${url}`, { method: 'POST' })).status).toBe(401);
    expect((await env()).links[0]?.cluster).toMatchObject({ approval: null, blocked: expect.stringContaining('read/write') });
    expect(await harness.api<FeatureLinkResult>('POST', url, { ...ref, action: 'link', approval: 'true' })).toMatchObject({ outcome: 'refused' });
    await expect(harness.api('POST', url, { ...ref, action: 'contexts' })).rejects.toThrow(/409: .*read\/write/);
    await expect(harness.api('POST', `${base()}/changes/harden-auth/env/session`, { ...ref, kind: 'link' })).rejects.toThrow(/400: .*Unknown kind/);
  });
});
