import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { tempDir } from './helpers/tmp.js';

let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('scope-internal-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('the app\'s own folder', () => {
  const scopesFile = () => path.join(dataDir, 'scopes.json');
  beforeEach(() => fs.rmSync(scopesFile(), { force: true }));

  it('is the scratch scope, and no repo or folder is ever internal', async () => {
    const { ScopeStore } = await import('../src/scopes.js');
    const store = new ScopeStore();
    const scratch = store.scratch();
    expect(scratch.internal).toBe(true);
    expect(store.get(scratch.id)!.internal).toBe(true);
    expect(store.list().find((scope) => scope.id === scratch.id)!.internal).toBe(true);
    const folder = store.add({ kind: 'folder', path: dataDir });
    expect(folder.internal).toBeUndefined();
    expect(store.list().find((scope) => scope.id === folder.id)!.internal).toBeUndefined();
  });

  it('keeps a code repo the app added in the background until the user adds it by hand', async () => {
    const { ScopeStore } = await import('../src/scopes.js');
    const store = new ScopeStore();
    const added = store.add({ kind: 'folder', path: dataDir, background: true });
    expect(added.background).toBe(true);
    expect(store.add({ kind: 'folder', path: dataDir, background: true }).background).toBe(true);
    expect(store.add({ kind: 'folder', path: dataDir }).background).toBeUndefined();
    expect(new ScopeStore().list().find((scope) => scope.id === added.id)!.background).toBeUndefined();
  });

  it('is recognised by its path, so a scopes.json with a "Scratch" workspace needs no migration', async () => {
    const { paths } = await import('../src/paths.js');
    const { scopeIdOf, ScopeStore } = await import('../src/scopes.js');
    const dir = paths.scratch();
    fs.mkdirSync(dir, { recursive: true });
    // What an install that already had the rail's old Scratch workspace has on disk.
    const stored = { scopes: [{ id: scopeIdOf({ kind: 'folder', path: dir }), kind: 'folder', label: 'Scratch', path: dir, addedAt: '2026-12-01T00:00:00Z' }], ordered: true };
    fs.writeFileSync(scopesFile(), JSON.stringify(stored, null, 2));
    const before = fs.readFileSync(scopesFile(), 'utf8');

    const store = new ScopeStore();
    const [listed] = store.list();
    expect(listed!.label).toBe('Scratch');
    expect(listed!.internal).toBe(true);
    expect(store.get(listed!.id)!.internal).toBe(true);
    // Read only: the flag is derived, so nothing is rewritten and the id stays the one the sessions point at.
    expect(fs.readFileSync(scopesFile(), 'utf8')).toBe(before);
    expect(listed!.id).toBe(scopeIdOf({ kind: 'folder', path: dir }));
  });

  it('refuses a Workspace Master, and starts none there', async () => {
    const { NO_WORKSPACE_MASTER, SessionHost } = await import('../src/sessions.js');
    const { EventHub } = await import('../src/ws.js');
    const { ScopeStore } = await import('../src/scopes.js');
    const store = new ScopeStore();
    const scratch = store.scratch();
    const host = new SessionHost({
      hub: new EventHub(),
      timeline: { append: () => undefined, list: () => [], replace: () => undefined, read: () => [], remove: () => undefined } as never,
      scopes: store as never,
      settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
      models: { cached: () => [] } as never,
      copilot: { ready: async () => false, cachedStatus: () => null, cachedModels: () => [] } as never,
      attachments: { textOf: async () => null } as never,
      secrets: { names: () => [] } as never,
    });

    await expect(host.ensureWorkspaceMaster(scratch as Scope)).rejects.toThrow(NO_WORKSPACE_MASTER);
    await expect(host.ensureWorkspaceMaster(scratch as Scope)).rejects.toMatchObject({ status: 409 });
    expect(host.workspaceMasterOf(scratch.id)).toBeNull();
    expect(host.summaries(scratch.id)).toEqual([]);
  }, 30_000);
});
