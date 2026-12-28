import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AUTO_END,
  initialInstructions,
  purposeOf,
  refreshInstructions,
  workspaceBlock,
  type MemberRepo,
} from '../src/multi-repo.js';
import { tempDir } from './helpers/tmp.js';

const repo = (label: string, over: Partial<MemberRepo> = {}): MemberRepo => ({
  id: `id-${label}`, label, path: `/r/${label}`, onDisk: true, ...over,
});

describe('multi-repo instructions', () => {
  it('takes the first prose paragraph of a README as the repo\'s purpose', () => {
    const readme = '# ui\n\n[![build](x.svg)](y)\n\n<p>logo</p>\n\nThe **planning** UI, built on [Angular](https://a).\nIt calls the aggregator.\n\nMore.';
    expect(purposeOf(readme)).toBe('The planning UI, built on Angular. It calls the aggregator.');
    expect(purposeOf('# only a heading\n')).toBeNull();
    expect(purposeOf('x'.repeat(500))!.length).toBe(240);
  });

  it('rewrites only its own block when the repos change, and keeps the user\'s words', () => {
    const first = initialInstructions('Planning', [repo('ui')]);
    const edited = `${first}\nThe ui calls the aggregator's /features endpoint.\n`;
    const next = refreshInstructions(edited, 'Planning', [repo('ui'), repo('service', { remote: 'github.com/o/service' })]);
    expect(next).toContain('The ui calls the aggregator\'s /features endpoint.');
    expect(next).toContain('**service** (`github.com/o/service`)');
    expect(next.split(AUTO_END).length).toBe(2);
    expect(refreshInstructions(next, 'Planning', [repo('ui'), repo('service', { remote: 'github.com/o/service' })])).toBe(next);
  });

  it('puts the block back under the first heading when the user deleted it', () => {
    const next = refreshInstructions('# Mine\n\nContracts live in the service.', 'Planning', [repo('ui')]);
    expect(next.startsWith('# Mine\n\n<!-- howlness:auto:start')).toBe(true);
    expect(next).toContain('Contracts live in the service.');
  });

  it('tells a repo session where it works, and the workspace\'s own session that it works in none', () => {
    const context = { label: 'Planning', dir: '/g', repos: [repo('ui'), repo('service', { onDisk: false })], instructions: '# Planning\nshared' };
    const inUi = workspaceBlock({ ...context, here: 'id-ui' });
    expect(inUi).toContain('- ui: /r/ui ← this session works here');
    expect(inUi).toContain('not cloned yet');
    expect(inUi).toContain('This repo is part of the multi-repo workspace "Planning"');
    expect(inUi).toContain('shared');
    const hub = workspaceBlock({ ...context, here: null });
    expect(hub).toContain('belongs to the multi-repo workspace "Planning" itself');
    expect(hub).not.toContain('← this session works here');
  });
});

describe('multi-repo workspaces in the scope store', () => {
  let dataDir = '';
  let previous: string | undefined;
  beforeAll(() => {
    dataDir = tempDir('multi-repo-');
    previous = process.env.HOWLNESS_DATA_DIR;
    process.env.HOWLNESS_DATA_DIR = dataDir;
  });
  afterAll(() => {
    if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
    else process.env.HOWLNESS_DATA_DIR = previous;
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  beforeEach(() => fs.rmSync(path.join(dataDir, 'scopes.json'), { force: true }));

  const folder = (name: string) => {
    const dir = path.join(dataDir, 'repos', name);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };

  it('groups repos that stay normal workspaces, one workspace per repo', async () => {
    const { ScopeStore } = await import('../src/scopes.js');
    const store = new ScopeStore();
    const ui = store.add({ kind: 'folder', path: folder('ui') });
    const api = store.add({ kind: 'folder', path: folder('api') });
    const group = store.createGroup({ label: ' Planning ', members: [ui.id, api.id, ui.id] });
    expect(group.label).toBe('Planning');
    expect(group.members).toEqual([ui.id, api.id]);
    expect(fs.existsSync(group.path)).toBe(true);
    expect(store.get(ui.id)!.group).toBe(group.id);
    expect(store.workspaceOf(api.id)!.id).toBe(group.id);
    expect(store.workspaceOf(group.id)!.id).toBe(group.id);

    expect(() => store.createGroup({ label: 'Other', members: [ui.id] })).toThrow(/already in the multi-repo workspace Planning/);
    expect(() => store.createGroup({ label: 'Nested', members: [group.id] })).toThrow(/multi-repo workspace itself/);
    expect(() => store.createGroup({ label: 'Scratch', members: [store.scratch().id] })).toThrow(/not a workspace you added/);
    expect(() => store.createGroup({ label: '', members: [] })).toThrow(/name/);

    // Kept across a restart.
    expect(new ScopeStore().get(api.id)!.group).toBe(group.id);
  });

  it('turns a removed repo back into a plain workspace, and keeps the repos when the workspace goes', async () => {
    const { ScopeStore } = await import('../src/scopes.js');
    const store = new ScopeStore();
    const ui = store.add({ kind: 'folder', path: folder('ui') });
    const api = store.add({ kind: 'folder', path: folder('api') });
    const group = store.createGroup({ label: 'Planning', members: [ui.id, api.id] });

    expect(store.setMembers(group.id, [api.id]).members).toEqual([api.id]);
    expect(store.get(ui.id)!.group).toBeUndefined();
    expect(() => store.setMembers(ui.id, [])).toThrow(/not a multi-repo workspace/);

    store.remove(api.id);
    expect(store.get(group.id)!.members).toEqual([]);

    store.setMembers(group.id, [ui.id]);
    store.remove(group.id);
    expect(store.get(ui.id)!.group).toBeUndefined();
    expect(store.workspaceOf(ui.id)).toBeNull();
  });
});
