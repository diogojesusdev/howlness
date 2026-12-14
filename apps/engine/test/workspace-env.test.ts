import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { LocalEnvs, MANIFEST, RUNBOOK, cleanManifest, type LocalEnvDeps } from '../src/env/localenv.js';
import {
  migrateWorkspaceRun,
  readWorkspaceRunbook,
  runbookFromLegacy,
  runbookTemplate,
  saveWorkspaceRunbook,
  workspaceCheckouts,
  workspaceEnvDir,
  workspaceStatus,
} from '../src/env/workspace.js';
import { RunManager } from '../src/runs.js';
import type { ScopeStore } from '../src/scopes.js';
import type { SessionHost } from '../src/sessions.js';
import { tempDir } from './helpers/tmp.js';

/**
 * The workspace environment: the same env.json / RUNBOOK.md model a change has,
 * for a folder or repo without a change. These tests are about the two things
 * that must never loosen: which commands may run (only env.json, in the
 * workspace's own folders) and which files a link may write.
 */

let root = '';
let folder = '';
let previousData: string | undefined;
let calls: string[];
let open: Set<number>;
let healthy: Set<string>;
let ignored: Set<string>;

const scopeOf = (): Scope => ({
  id: 'folder_demo',
  kind: 'folder',
  label: 'Demo App',
  path: folder,
  addedAt: new Date(0).toISOString(),
});

const dirOf = () => workspaceEnvDir(scopeOf().id);

const envs = (extra: Partial<LocalEnvDeps> = {}) => new LocalEnvs({
  portOpen: async (port) => open.has(port),
  healthy: async (url) => healthy.has(url),
  spawnDetached: async (command, cwd, log) => {
    calls.push(`spawn ${command} @ ${cwd} > ${path.basename(log)}`);
  },
  runCommand: async (command, cwd) => {
    calls.push(`run ${command} @ ${cwd}`);
    // A declared stop command is what ends the service.
    open.clear();
    return { code: 0, output: '' };
  },
  killPort: async (port) => {
    calls.push(`kill ${port}`);
    open.delete(port);
  },
  gitIgnored: async (file) => ignored.has(file),
  runScript: async () => ({ code: 0, stdout: '', stderr: '' }),
  kubectl: async () => ({ code: 1, stdout: '', stderr: 'no cluster in tests' }),
  now: () => 1_000_000,
  ...extra,
});

/** A workspace whose env.json the agent wrote: one service, its own log folder. */
function writeManifest(data: unknown): void {
  fs.mkdirSync(dirOf(), { recursive: true });
  fs.writeFileSync(path.join(dirOf(), MANIFEST), typeof data === 'string' ? data : JSON.stringify(data));
}

const oneService = (extra: Record<string, unknown> = {}) => ({
  services: [{
    name: 'web',
    port: 4310,
    url: 'http://localhost:4310',
    start: { command: 'npm start' },
    stop: { command: 'npm run stop' },
    ...extra,
  }],
});

beforeEach(() => {
  root = tempDir('workspace-env-');
  previousData = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
  folder = path.join(root, 'project');
  fs.mkdirSync(folder, { recursive: true });
  calls = [];
  open = new Set();
  healthy = new Set();
  ignored = new Set();
});

afterEach(() => {
  if (previousData === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previousData;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('workspace environment folder and checkouts', () => {
  it('lives under env/<scopeId>, with the folder and its worktrees as checkouts', () => {
    expect(dirOf()).toBe(path.join(root, 'data', 'env', 'folder_demo'));
    const worktree = path.join(root, 'data', 'repos', 'worktrees', 'folder_demo', 'feature-a');
    fs.mkdirSync(worktree, { recursive: true });
    fs.writeFileSync(path.join(root, 'data', 'repos', 'worktrees', 'folder_demo', 'stray.txt'), 'x');
    expect(workspaceCheckouts(scopeOf()).map((checkout) => checkout.dir)).toEqual([folder, worktree]);
  });

  it('reports no manifest before the agent writes one', async () => {
    const status = await workspaceStatus(envs(), scopeOf());
    expect(status).toMatchObject({ manifest: false, runbook: false, change: 'Demo App', dir: dirOf(), services: [], links: [] });
  });
});

describe('workspace environment safety', () => {
  it('starts only the exact command env.json holds and the operator was shown', async () => {
    writeManifest(oneService());
    const manager = envs();
    await expect(manager.act(scopeOf().id, dirOf(), workspaceCheckouts(scopeOf()), { action: 'start', service: 'web', confirm: 'npm start && rm -rf /' }))
      .rejects.toThrow(/changed since you looked/);
    expect(calls).toEqual([]);
    await manager.act(scopeOf().id, dirOf(), workspaceCheckouts(scopeOf()), { action: 'start', service: 'web', confirm: 'npm start' });
    expect(calls).toEqual([`spawn npm start @ ${dirOf()} > web.log`]);
  });

  it('refuses a cwd outside the workspace folder, its worktrees and the env folder', async () => {
    const outside = path.join(root, 'elsewhere');
    fs.mkdirSync(outside, { recursive: true });
    writeManifest(oneService({ start: { command: 'npm start', cwd: outside } }));
    await expect(envs().act(scopeOf().id, dirOf(), workspaceCheckouts(scopeOf()), { action: 'start', service: 'web', confirm: 'npm start' }))
      .rejects.toThrow(/outside the environment folder and the checkouts/);
    // The workspace folder itself is fine.
    writeManifest(oneService({ start: { command: 'npm start', cwd: folder } }));
    await envs().act(scopeOf().id, dirOf(), workspaceCheckouts(scopeOf()), { action: 'start', service: 'web', confirm: 'npm start' });
    expect(calls).toEqual([`spawn npm start @ ${folder} > web.log`]);
  });

  it('links a file in the env folder but never a tracked file of the repo', async () => {
    writeManifest({
      services: [{ name: 'web', port: 4310 }, { name: 'api', port: 4311 }],
      links: [
        { from: 'web', to: 'api', file: '.env.local', key: 'API_URL', value: 'http://localhost:4311' },
        { from: 'api', to: 'web', file: path.join(folder, 'settings.json'), key: 'WEB_URL', value: 'http://localhost:4310' },
      ],
    });
    const manager = envs();
    const checkouts = workspaceCheckouts(scopeOf());
    await manager.act(scopeOf().id, dirOf(), checkouts, { action: 'link', link: 0, from: 'web', to: 'api' });
    expect(fs.readFileSync(path.join(dirOf(), '.env.local'), 'utf8')).toContain('API_URL=http://localhost:4311');
    // A file of the project folder that git does not ignore is off limits.
    await expect(manager.act(scopeOf().id, dirOf(), checkouts, { action: 'link', link: 1, from: 'api', to: 'web' }))
      .rejects.toThrow(/not ignored by git/);
    ignored.add(path.join(folder, 'settings.json'));
    await manager.act(scopeOf().id, dirOf(), checkouts, { action: 'link', link: 1, from: 'api', to: 'web' });
    expect(fs.readFileSync(path.join(folder, 'settings.json'), 'utf8')).toContain('WEB_URL=http://localhost:4310');
  });

  it('refuses a link file outside the workspace', async () => {
    writeManifest({
      services: [{ name: 'web', port: 4310 }, { name: 'api', port: 4311 }],
      links: [{ from: 'web', to: 'api', file: '../../outside.env', key: 'API', value: 'x' }],
    });
    await expect(envs().act(scopeOf().id, dirOf(), workspaceCheckouts(scopeOf()), { action: 'link', link: 0, from: 'web', to: 'api' }))
      .rejects.toThrow(/outside the environment folder and the checkouts/);
  });
});

describe('the runbook', () => {
  it('answers the template until the agent writes one, and a save creates it', async () => {
    const missing = await readWorkspaceRunbook(scopeOf());
    expect(missing.exists).toBe(false);
    expect(missing.etag).toBe('');
    expect(missing.text).toBe(runbookTemplate(scopeOf()));
    await saveWorkspaceRunbook(scopeOf(), { text: '# ours\n', etag: '' });
    const saved = await readWorkspaceRunbook(scopeOf());
    expect(saved).toMatchObject({ exists: true, text: '# ours\n' });
    // A hand edit that started from another version is refused, and force keeps it.
    await expect(saveWorkspaceRunbook(scopeOf(), { text: '# theirs\n', etag: 'stale' })).rejects.toMatchObject({ status: 409 });
    expect(fs.readFileSync(path.join(dirOf(), RUNBOOK), 'utf8')).toBe('# ours\n');
    await saveWorkspaceRunbook(scopeOf(), { text: '# forced\n', etag: 'stale', force: true });
    expect(fs.readFileSync(path.join(dirOf(), RUNBOOK), 'utf8')).toBe('# forced\n');
  });
});

describe('migration from profile.json and run.json', () => {
  const seed = (profile: unknown, report: unknown = null) => {
    const runDir = path.join(root, 'data', 'runs', 'folder_demo');
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(path.join(runDir, 'profile.json'), JSON.stringify(profile));
    if (report) fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify(report));
    return runDir;
  };

  it('turns one profile into one service and a readable runbook, leaving the old files', () => {
    const runDir = seed({
      summary: 'A Vite app.',
      prerequisites: ['Node 22'],
      setupSteps: ['npm ci'],
      startCommand: 'npm run dev',
      workingDir: folder,
      url: 'http://localhost:5173',
      ports: [5173],
      envVars: [{ name: 'API_KEY', where: 'the user\'s notes' }],
      notes: 'The first start compiles.',
      verifiedAt: '2026-12-01T00:00:00.000Z',
    }, { ports: [5173], url: 'http://localhost:5173', stopCommand: 'Stop-Process -Name node' });
    expect(migrateWorkspaceRun(scopeOf())).toBe(true);
    const manifest = cleanManifest(JSON.parse(fs.readFileSync(path.join(dirOf(), MANIFEST), 'utf8')));
    expect(manifest.services).toHaveLength(1);
    expect(manifest.services[0]).toMatchObject({
      name: 'demo-app',
      port: 5173,
      url: 'http://localhost:5173',
      start: { command: 'npm run dev', cwd: folder },
      stop: { command: 'Stop-Process -Name node', cwd: folder },
    });
    const runbook = fs.readFileSync(path.join(dirOf(), RUNBOOK), 'utf8');
    expect(runbook).toContain('A Vite app.');
    expect(runbook).toContain('npm run dev');
    expect(runbook).toContain('API_KEY');
    expect(runbook).not.toContain('sk-');
    expect(runbook).toContain('Last verified: 2026-12-01T00:00:00.000Z');
    // The old files are untouched and the migration is not repeated.
    expect(fs.readFileSync(path.join(runDir, 'profile.json'), 'utf8')).toContain('npm run dev');
    expect(migrateWorkspaceRun(scopeOf())).toBe(false);
  });

  it('drops a working directory the workspace may not run in', () => {
    seed({ startCommand: 'npm start', workingDir: path.join(root, 'elsewhere') });
    expect(migrateWorkspaceRun(scopeOf())).toBe(true);
    const manifest = cleanManifest(JSON.parse(fs.readFileSync(path.join(dirOf(), MANIFEST), 'utf8')));
    expect(manifest.services[0]!.start).toEqual({ command: 'npm start', cwd: null });
    expect(runbookFromLegacy(scopeOf())).toContain('Working folder');
  });

  it('does nothing when there is no old profile', () => {
    expect(migrateWorkspaceRun(scopeOf())).toBe(false);
    expect(fs.existsSync(path.join(dirOf(), MANIFEST))).toBe(false);
  });
});

describe('RunManager on the environment', () => {
  const manager = (env: LocalEnvs, created: Array<Record<string, unknown>>) => new RunManager(
    { get: (id: string) => (id === 'folder_demo' ? scopeOf() : null) } as unknown as ScopeStore,
    {
      records: () => (created.length ? [{ id: 'session_run', scopeId: 'folder_demo', kind: 'temporary', state: 'running' }] : []),
      create: async (input: Record<string, unknown>) => {
        created.push(input);
        return { id: 'session_run' } as never;
      },
      remove: async () => undefined,
    } as unknown as SessionHost,
    env,
  );

  it('starts the services env.json describes, with the commands the dialog confirmed', async () => {
    writeManifest(oneService());
    const created: Array<Record<string, unknown>> = [];
    const run = manager(envs(), created);
    await expect(run.start(scopeOf(), {})).rejects.toThrow(/changed since you looked/);
    await run.start(scopeOf(), { confirm: ['npm start'] });
    expect(calls).toEqual([`spawn npm start @ ${dirOf()} > web.log`]);
    expect(created).toEqual([]);
  });

  it('sends the agent only when there is no env.json, and tells it the new files', async () => {
    const created: Array<Record<string, unknown>> = [];
    const run = manager(envs(), created);
    const state = await run.start(scopeOf());
    expect(state.state).toBe('starting');
    expect(created).toHaveLength(1);
    const prompt = String(created[0]!.prompt);
    expect(prompt).toContain(path.join(dirOf(), MANIFEST));
    expect(prompt).toContain(RUNBOOK);
    expect(prompt).toContain('detached');
    expect(prompt).not.toContain('profile.json');
    expect(prompt).not.toContain('run.json');
  });

  it('migrates a legacy run before deciding, then starts nothing without a start command', async () => {
    const runDir = path.join(root, 'data', 'runs', 'folder_demo');
    fs.mkdirSync(runDir, { recursive: true });
    fs.writeFileSync(path.join(runDir, 'profile.json'), JSON.stringify({ startCommand: 'npm start', workingDir: folder, ports: [4310] }));
    const created: Array<Record<string, unknown>> = [];
    const run = manager(envs(), created);
    // Migrated, and the manifest's command is not one the (empty) dialog confirmed.
    await expect(run.start(scopeOf(), {})).rejects.toThrow(/changed since you looked/);
    expect(fs.existsSync(path.join(dirOf(), MANIFEST))).toBe(true);
    expect(created).toEqual([]);
  });

  it('stops what runs through env.json stop commands', async () => {
    writeManifest(oneService());
    open.add(4310);
    const created: Array<Record<string, unknown>> = [];
    const run = manager(envs(), created);
    const before = await run.state(scopeOf());
    expect(before).toMatchObject({ state: 'running', url: 'http://localhost:4310', ports: [4310], hasProfile: true });
    const after = await run.stop(scopeOf());
    expect(calls).toEqual([`run npm run stop @ ${dirOf()}`]);
    expect(after.state).toBe('stopped');
  });
});
