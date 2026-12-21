import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ChangeDetail,
  EngineEvent,
  OpenSpecOverview,
  OpenSpecConfigPayload,
  Scope,
  SessionSummary,
  StagePreview,
  TaskTickResult,
  ValidationReport,
} from '@howlness/protocol';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';
import { copyFixture } from './openspec/fixtures.js';
import { removeTempDir } from './helpers/tmp.js';

/**
 * The OpenSpec feature on a booted engine: a folder scope on a temp copy of
 * the tdd-store fixture is detected, listed and watched; a plain folder gets
 * nothing. Validation is checked either way (with or without the CLI).
 */
let harness: Harness;
let store = '';
let storeScope: Scope;
let plainScope: Scope;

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

async function status(method: string, url: string, body?: unknown): Promise<number> {
  const response = await fetch(`${harness.base}${url}`, {
    method,
    headers: { authorization: `Bearer ${harness.token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  await response.text();
  return response.status;
}

/** Collects engine events from the moment it connects. */
async function listen(): Promise<{ events: EngineEvent[]; close: () => void }> {
  const socket = new WebSocket(`${harness.base.replace('http', 'ws')}/events?token=${harness.token}`);
  const events: EngineEvent[] = [];
  socket.on('message', (data) => events.push(JSON.parse(String(data)) as EngineEvent));
  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => resolve());
    socket.once('error', reject);
  });
  return { events, close: () => socket.close() };
}

describe('OpenSpec (engine)', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort());
    store = copyFixture('tdd-store');
    storeScope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: store });
    // The code stages need a repo picked for the change: this store's own folder is its target here.
    await harness.api('PUT', `/api/scopes/${storeScope.id}/openspec/changes/harden-auth/repos`, { repos: [{ kind: 'folder', path: store }] });
    plainScope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace });
  }, 90_000);

  afterAll(async () => {
    await harness?.stop();
    if (store) removeTempDir(store);
  });

  it('decorates the store scope and leaves a plain folder alone', async () => {
    expect(storeScope.openspec).toMatchObject({ root: path.resolve(store), storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2 });
    expect('openspec' in plainScope).toBe(false);
    const state = await harness.api<{ scopes: Scope[] }>('GET', '/api/state');
    expect(state.scopes.find((scope) => scope.id === storeScope.id)?.openspec?.storeId).toBe('fixture-store');
    expect('openspec' in state.scopes.find((scope) => scope.id === plainScope.id)!).toBe(false);
    // Computed, never stored.
    expect(fs.readFileSync(path.join(harness.dataDir, 'scopes.json'), 'utf8')).not.toContain('fixture-store');
  });

  it('lists two active changes, one archived and the specs', async () => {
    const overview = await harness.api<OpenSpecOverview>('GET', `/api/scopes/${storeScope.id}/openspec`);
    expect(overview.changes.map((change) => change.id).sort()).toEqual(['add-dark-mode', 'harden-auth']);
    expect(overview.archived.map((change) => change.id)).toEqual(['2026-11-30-add-profile-photo']);
    expect(overview.specs.map((spec) => spec.id)).toEqual(['auth', 'profile']);
    expect(overview.schema).toMatchObject({ name: 'tdd-workflow', source: 'custom' });
    expect(overview.info.storeId).toBe('fixture-store');
  });

  it('opens a change with its tasks and its delta', async () => {
    const detail = await harness.api<ChangeDetail>('GET', `/api/scopes/${storeScope.id}/openspec/changes/harden-auth`);
    expect(detail.taskList).toMatchObject({ done: 3, total: 7 });
    expect(detail.deltas[0]!.counts).toEqual({ added: 1, modified: 1, removed: 1, renamed: 1 });
    const delta = await harness.api<{ changes: Array<{ kind: string }> }>('GET',
      `/api/scopes/${storeScope.id}/openspec/changes/harden-auth/delta?path=${encodeURIComponent('openspec/changes/harden-auth/specs/auth/spec.md')}`);
    expect(delta.changes.map((change) => change.kind)).toEqual(['renamed', 'removed', 'modified', 'added']);
    expect(await status('GET', `/api/scopes/${storeScope.id}/openspec/changes/..%2F..%2Fspecs`)).toBe(404);
    expect(await status('GET', `/api/scopes/${storeScope.id}/openspec/specs/auth`)).toBe(200);
  });

  it('emits openspec.changed when tasks.md is touched', async () => {
    const socket = await listen();
    try {
      fs.appendFileSync(path.join(store, 'openspec/changes/harden-auth/tasks.md'), '- [ ] 4.1 one more\n');
      const event = await harness.waitFor(async () => socket.events.find((item) => item.type === 'openspec.changed' && item.change === 'harden-auth'), 15_000);
      expect(event).toMatchObject({ type: 'openspec.changed', scopeId: storeScope.id, change: 'harden-auth' });
      expect(event.type === 'openspec.changed' && event.openspec?.activeChanges).toBe(2);
      const detail = await harness.api<ChangeDetail>('GET', `/api/scopes/${storeScope.id}/openspec/changes/harden-auth`);
      expect(detail.taskList).toMatchObject({ done: 3, total: 8 });
    } finally {
      socket.close();
    }
  }, 30_000);

  it('saves an artifact with its etag and refuses a stale one', async () => {
    const detail = await harness.api<ChangeDetail>('GET', `/api/scopes/${storeScope.id}/openspec/changes/add-dark-mode`);
    const design = detail.documents.find((doc) => doc.name === 'design.md')!;
    const url = `/api/scopes/${storeScope.id}/openspec/file`;
    expect(await status('PUT', url, { path: design.path, text: 'mine', etag: 'stale' })).toBe(409);
    const saved = await harness.api<{ etag: string }>('PUT', url, { path: design.path, text: `${design.text}\nMore.\n`, etag: design.etag });
    expect(saved.etag).not.toBe(design.etag);
    expect(fs.readFileSync(path.join(store, design.path), 'utf8')).toContain('More.');
    expect(await status('PUT', url, { path: 'openspec/../README.md', text: 'x', etag: '' })).toBe(400);
  });

  it('validates through the CLI, or says how to install it', async () => {
    const report = await harness.api<ValidationReport>('POST', `/api/scopes/${storeScope.id}/openspec/validate`, { change: 'harden-auth' });
    if (report.cli.found) {
      expect(report.error).toBeNull();
      expect(report.ok).toBe(false);
      expect(report.items.find((item) => item.id === 'harden-auth')?.valid).toBe(false);
    } else {
      expect(report.error).toBeTruthy();
      expect(report.install).toMatch(/openspec/);
    }
  }, 60_000);

  it('validates one picked change, active or archived, and refuses an unknown name', async () => {
    const base = `/api/scopes/${storeScope.id}/openspec/validate`;
    const active = await harness.api<ValidationReport>('POST', base, { change: 'harden-auth' });
    if (!active.cli.found) return;
    expect(active).toMatchObject({ change: 'harden-auth', error: null });
    expect(active.items.map((item) => item.id)).toEqual(['harden-auth']);
    // An archived change validates by its dated folder id or its plain name, and the report names the plain change.
    const dated = await harness.api<ValidationReport>('POST', base, { change: '2026-11-30-add-profile-photo' });
    expect(dated).toMatchObject({ change: 'add-profile-photo', error: null });
    expect(dated.items.map((item) => item.id)).toEqual(['add-profile-photo']);
    const plain = await harness.api<ValidationReport>('POST', base, { change: 'add-profile-photo' });
    expect(plain).toMatchObject({ change: 'add-profile-photo', error: null });
    expect(plain.items.map((item) => item.id)).toEqual(['add-profile-photo']);
    await expect(harness.api('POST', base, { change: 'no-such-change' })).rejects.toThrow(/404/);
  }, 60_000);

  it('has no OpenSpec routes for a plain folder', async () => {
    expect(await status('GET', `/api/scopes/${plainScope.id}/openspec`)).toBe(404);
    expect(await status('POST', `/api/scopes/${plainScope.id}/openspec/validate`, {})).toBe(404);
    expect(await status('GET', '/api/scopes/missing/openspec')).toBe(404);
    expect(await status('POST', `/api/scopes/${plainScope.id}/openspec/changes/x/stages/Propose`, {})).toBe(404);
  });

  describe('stages', () => {
    const base = () => `/api/scopes/${storeScope.id}/openspec`;

    it('starts Propose on a change as a tagged session with the composed prompt, and re-publishes the change', async () => {
      const socket = await listen();
      try {
        const preview = await harness.api<StagePreview>('POST', `${base()}/changes/add-dark-mode/stages/Propose/preview`, {});
        expect(preview).toMatchObject({ change: 'add-dark-mode', stage: 'Propose', followUp: null, skill: 'openspec-propose', tier: 'strong', enabled: true });
        // The composer picks the session id before sending: the stage starts with that id, so its draft row can become it.
        const sessionId = '11111111-2222-4333-8444-555555555555';
        const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/add-dark-mode/stages/Propose`, { notes: 'Keep it small.', sessionId });
        expect(session.id).toBe(sessionId);
        expect(session.openspec).toEqual({ change: 'add-dark-mode', stage: 'Propose' });
        expect(session.title).toBe('Propose · add-dark-mode');
        expect(session.skills).toEqual(['openspec-propose']);
        const message = await waitForItem(harness, session.id, (item) => item.kind === 'user');
        expect(message.text).toBe(`${preview.prompt}\n\nKeep it small.`);
        expect(message.text).toMatch(/^Work on change add-dark-mode \("Add a dark mode"\)\.\n.*Ask the open questions with ask_user/s);
        // The tag is persisted and comes back in the state and in the change detail.
        const state = await harness.api<{ sessions: SessionSummary[] }>('GET', '/api/state');
        expect(state.sessions.find((item) => item.id === session.id)?.openspec).toEqual({ change: 'add-dark-mode', stage: 'Propose' });
        const detail = await harness.api<ChangeDetail>('GET', `${base()}/changes/add-dark-mode`);
        expect(detail.sessions.map((item) => item.id)).toContain(session.id);
        expect(detail.actions.find((action) => action.name === 'Propose')?.lastRun?.sessionId).toBe(session.id);
        // The session's state changes reach the tab as openspec.changed for its change.
        await harness.waitFor(async () => socket.events.find((event) => event.type === 'openspec.changed' && event.change === 'add-dark-mode'), 15_000);
      } finally {
        socket.close();
      }
    }, 60_000);

    it('refuses Archive (and a second Apply) while Apply runs, with 409 and the reason', async () => {
      const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/harden-auth/stages/Apply`, { notes: '[ask]' });
      expect(session.openspec).toEqual({ change: 'harden-auth', stage: 'Apply' });
      // The mock model asks a question for "[ask]": the session stays at work.
      await harness.waitFor(async () => {
        const detail = await harness.api<ChangeDetail>('GET', `${base()}/changes/harden-auth`);
        return detail.actions.find((action) => action.name === 'Apply')?.running ? detail : null;
      }, 30_000);
      const archive = await fetch(`${harness.base}${base()}/changes/harden-auth/stages/Archive`, {
        method: 'POST', headers: { authorization: `Bearer ${harness.token}`, 'content-type': 'application/json' }, body: '{}',
      });
      expect(archive.status).toBe(409);
      expect((await archive.json() as { error: string }).error).toMatch(/other sessions of this change finish/);
      expect(await status('POST', `${base()}/changes/harden-auth/stages/Apply`, {})).toBe(409);
      // add-dark-mode has no tasks yet: its Apply gate is closed.
      expect(await status('POST', `${base()}/changes/add-dark-mode/stages/Apply`, {})).toBe(409);
      // Open PR is a stage now (whether it may start depends on the folder's GitHub remote).
      expect(await status('POST', `${base()}/changes/harden-auth/stages/Open%20PR/preview`, {})).toBe(200);
    }, 60_000);

    it('ticks a task through the route, guarded by the etag', async () => {
      const detail = await harness.api<ChangeDetail>('GET', `${base()}/changes/harden-auth`);
      const tasks = detail.documents.find((doc) => doc.path === detail.taskList!.path)!;
      const item = detail.taskList!.items.find((entry) => !entry.done)!;
      const ticked = await harness.api<TaskTickResult>('POST', `${base()}/changes/harden-auth/tasks/${item.line}`, { done: true, etag: tasks.etag });
      expect(ticked.taskList.done).toBe(detail.taskList!.done + 1);
      expect(fs.readFileSync(path.join(store, tasks.path), 'utf8').split(/\r?\n/)[item.line - 1]).toMatch(/^\s*- \[x\]/);
      expect(await status('POST', `${base()}/changes/harden-auth/tasks/${item.line}`, { done: false, etag: tasks.etag })).toBe(409);
    });

    it('starts a new change with Propose, and keeps per-scope settings and the review override', async () => {
      const created = await harness.api<{ change: string; session: SessionSummary }>('POST', `${base()}/changes`, { description: 'Add a CSV export' });
      expect(created.change).toBe('add-a-csv-export');
      expect(created.session.openspec).toEqual({ change: 'add-a-csv-export', stage: 'Propose' });
      expect(fs.existsSync(path.join(store, 'openspec/changes/add-a-csv-export/.openspec.yaml'))).toBe(true);
      const overview = await harness.api<OpenSpecOverview>('GET', base());
      expect(overview.changes.map((change) => change.id)).toContain('add-a-csv-export');
      expect(await status('POST', `${base()}/changes`, { description: '' })).toBe(400);

      const settings = await harness.api<OpenSpecConfigPayload>('PUT', '/api/openspec/config', { skills: { Apply: '' }, templates: { Sync: 'Sync {change} now.' } });
      expect(settings).toMatchObject({ skills: { Apply: '' }, templates: { Sync: 'Sync {change} now.' } });
      expect(settings.stages.map((stage) => stage.name)).toContain('Open PR');
      expect(settings.variables).toContain('target repos');
      expect(await status('PUT', '/api/openspec/config', { skills: { Nope: 'x' } })).toBe(400);
      await harness.api('POST', `${base()}/changes/add-dark-mode/review-override`, { on: true });
      expect((await harness.api<ChangeDetail>('GET', `${base()}/changes/add-dark-mode`)).reviewOverride).toBe(true);
    }, 60_000);
  });
});
