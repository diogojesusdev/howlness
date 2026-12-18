import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cleanManifest,
  LocalEnvs,
  linkState,
  localEnvText,
  netstatPids,
  parseManifest,
  portOpen,
  readSetting,
  resolveInside,
  sameRepo,
  writeSetting,
  type LocalEnvDeps,
} from '../../src/env/localenv.js';
import { tempDir } from '../helpers/tmp.js';

let dir = '';
let repoDir = '';
let calls: string[];
let open: Set<number>;
let healthy: Set<string>;
let now: number;

const write = (data: unknown) => fs.writeFileSync(path.join(dir, 'env.json'), JSON.stringify(data));

/** Every machine-touching part faked: nothing starts, nothing listens, nothing is fetched. */
function envs(extra: Partial<LocalEnvDeps> = {}): LocalEnvs {
  return new LocalEnvs({
    portOpen: async (port) => open.has(port),
    healthy: async (url) => healthy.has(url),
    spawnDetached: async (command, cwd, log) => {
      calls.push(`spawn ${command} @ ${cwd} > ${path.basename(log)}`);
    },
    runCommand: async (command, cwd) => {
      calls.push(`run ${command} @ ${cwd}`);
      return { code: 0, output: '' };
    },
    killPort: async (port) => {
      calls.push(`kill ${port}`);
      open.delete(port);
    },
    kubectl: async () => ({ code: 1, stdout: '', stderr: 'no cluster in tests' }),
    now: () => now,
    ...extra,
  });
}

beforeEach(() => {
  dir = tempDir('localenv-');
  repoDir = tempDir('localenv-repo-');
  calls = [];
  open = new Set();
  healthy = new Set();
  now = 1_000_000;
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(repoDir, { recursive: true, force: true });
});

describe('env.json', () => {
  it('keeps what it understands and rejects the rest', () => {
    const manifest = cleanManifest({
      services: [{ name: 'ui', repo: 'o/ui', port: 4200, health: 'http://localhost:4200/', start: { command: 'npm start' } }],
      links: [{ from: 'ui', to: 'api', file: '.env', key: 'API', value: 'http://localhost:8081' }],
    });
    expect(manifest.services[0]).toMatchObject({ port: 4200, start: { command: 'npm start', cwd: null }, stop: null, remote: false });
    expect(manifest.links[0]).toMatchObject({ type: 'file', unlinkValue: '' });
    expect(() => cleanManifest({})).toThrow(/services/);
    expect(() => cleanManifest({ services: [{ name: 'a' }, { name: 'A' }] })).toThrow(/two services/);
    expect(() => cleanManifest({ services: [{ name: 'a', health: 'http://prod.example.com/' }] })).toThrow(/localhost/);
    expect(() => cleanManifest({ services: [], links: [{ from: 'a', to: 'b' }] })).toThrow(/link 1/);
  });

  it('accepts remote services and cluster (configmap) links', () => {
    const manifest = cleanManifest({
      services: [{ name: 'ft-api', remote: true, url: 'https://ft.example.com/api', namespace: 'ns', deployment: 'ft-api' }],
      links: [{ from: 'ft-ui', to: 'ft-api', type: 'configmap', namespace: 'ns', configmap: 'ui', key: 'API', value: 'https://ft.example.com/api', state: 'linked' }],
    });
    expect(manifest.services[0]).toMatchObject({ remote: true, health: 'https://ft.example.com/api', start: null });
    expect(manifest.links[0]).toMatchObject({ type: 'configmap', state: 'linked' });
    expect(() => cleanManifest({ services: [{ name: 'a', remote: true, url: 'ftp://x' }] })).toThrow(/http/);
    expect(() => cleanManifest({ services: [], links: [{ from: 'a', to: 'b', type: 'configmap', key: 'K', value: 'v' }] })).toThrow(/configmap/);
  });

  it('a missing or broken env.json is reported, not thrown, and nothing can run', async () => {
    expect((await envs().status('k', 'c', dir, [])).manifest).toBe(false);
    fs.writeFileSync(path.join(dir, 'env.json'), '{ nope');
    expect((await envs().status('k', 'c', dir, [])).error).toMatch(/not valid/);
    await expect(envs().act('k', dir, [], { action: 'start' })).rejects.toMatchObject({ status: 409 });
    expect(calls).toEqual([]);
  });
});

describe('helpers', () => {
  it('sameRepo matches a declared repo loosely', () => {
    expect(sameRepo('ui', 'org/ui')).toBe(true);
    expect(sameRepo('github.com/org/ui', 'org/ui')).toBe(true);
    expect(sameRepo('C:\\work\\worktrees\\c\\ui', 'org/ui')).toBe(true);
    expect(sameRepo('other', 'org/ui')).toBe(false);
    expect(sameRepo(null, 'org/ui')).toBe(false);
  });

  it('resolveInside allows only the env folder and the change\'s checkouts', () => {
    expect(resolveInside(dir, [{ dir: repoDir }], 'ui.env')).toEqual({ full: path.join(dir, 'ui.env'), checkout: null });
    expect(resolveInside(dir, [{ dir: repoDir }], path.join(repoDir, 'x', '.env')).checkout).toBe(repoDir);
    expect(() => resolveInside(dir, [{ dir: repoDir }], '../../etc/x')).toThrow(/outside/);
    expect(() => resolveInside(dir, [], path.join(repoDir, 'f'))).toThrow(/outside/);
  });

  it('reads and writes dotenv, properties, flat yaml and TypeScript object settings', () => {
    const env = '# api\nAPI_URL=https://dev.example/api\nOTHER=1\n';
    expect(readSetting(env, 'API_URL')).toBe('https://dev.example/api');
    expect(readSetting('export API_URL="http://x"\n', 'API_URL')).toBe('http://x');
    expect(readSetting('MY_API_URL=1\n', 'API_URL')).toBeNull();
    expect(readSetting('# API_URL=1\n', 'API_URL')).toBeNull();
    expect(writeSetting(env, 'API_URL', 'http://localhost:8081')).toBe('# api\nAPI_URL=http://localhost:8081\nOTHER=1\n');
    expect(writeSetting('A=1\r\n', 'B', '2')).toBe('A=1\r\nB=2\r\n');
    expect(writeSetting('', 'B', '2')).toBe('B=2\n');
    expect(writeSetting("  api:\n    'http://old',\n  scope: 1,\n", 'api', 'http://new')).toBe("  api:\n    'http://new',\n  scope: 1,\n");
    expect(writeSetting("  api: 'http://old',\n", 'api', 'http://new')).toBe("  api: 'http://new',\n");
  });

  it('linkState compares the setting with the linked value', () => {
    const link = { key: 'API_URL', value: 'http://localhost:8081' };
    expect(linkState('API_URL=http://localhost:8081/\n', link).status).toBe('linked');
    expect(linkState('API_URL="HTTP://LOCALHOST:8081"\n', link).status).toBe('linked');
    expect(linkState('API_URL=https://dev.example\n', link).status).toBe('unlinked');
    expect(linkState(null, link).status).toBe('unlinked');
  });

  it('netstatPids reads the listeners of a port in any language', () => {
    const out = [
      '  TCP    0.0.0.0:4200           0.0.0.0:0              LISTENING       1234',
      '  TCP    [::]:4200              [::]:0                 A OUVIR         1234',
      '  TCP    127.0.0.1:4200         127.0.0.1:55000        ESTABLISHED     999',
      '  TCP    0.0.0.0:42001          0.0.0.0:0              LISTENING       77',
    ].join('\r\n');
    expect(netstatPids(out, 4200)).toEqual([1234]);
    expect(netstatPids(out, 1)).toEqual([]);
  });

  it('portOpen sees a local listener', async () => {
    const server = http.createServer((_req, res) => res.end('ok'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      expect(await portOpen(port)).toBe(true);
    } finally {
      server.close();
    }
  });
});

describe('LocalEnvs.status', () => {
  it('probes each service by port and health URL, and reads the links', async () => {
    write({
      start: { command: 'start.cmd' },
      services: [
        { name: 'api', repo: 'org/api', port: 8081, health: 'http://localhost:8081/health', stop: { command: 'stop-api.cmd' } },
        { name: 'ui', repo: 'org/ui', port: 4200, start: { command: 'npm start', cwd: repoDir } },
        { name: 'worker' },
        { name: 'ft-api', remote: true, url: 'https://ft.example.com/', namespace: 'ns' },
      ],
      links: [
        { from: 'ui', to: 'api', file: 'ui.env', key: 'API_URL', value: 'http://localhost:8081', unlinkValue: 'https://dev.example' },
        { from: 'ft-ui', to: 'ft-api', type: 'configmap', namespace: 'ns', configmap: 'ui', key: 'API', value: 'https://ft.example.com/', state: 'linked', current: 'https://ft.example.com/', checkedAt: '2026-12-01T00:00:00Z' },
      ],
    });
    open.add(8081);
    healthy.add('http://localhost:8081/health');
    const status = await envs().status('k', 'add-x', dir, [{ dir: repoDir, repo: 'org/ui' }]);
    expect(status).toMatchObject({ change: 'add-x', dir, manifest: true, canStartAll: true });
    expect(status.services.map((service) => [service.name, service.status, service.canStart, service.canStop, service.remote])).toEqual([
      ['api', 'running', true, true, false],
      ['ui', 'stopped', true, true, false],
      ['worker', 'unknown', true, false, false],
      ['ft-api', 'stopped', false, false, true],
    ]);
    expect(status.services[1]).toMatchObject({ url: 'http://localhost:4200', stopsByPort: true });
    expect(status.links.map((link) => [link.type, link.status, link.canToggle])).toEqual([['file', 'unlinked', true], ['configmap', 'linked', false]]);
    expect(status.links[1]!.detail).toMatch(/API = https:\/\/ft\.example\.com\/ in ns\/ui \(read 2026-12-01/);
    expect(localEnvText(status)).toMatch(/- api · org\/api · port 8081 · running/);
    expect(calls).toEqual([]);
  });

  it('marks a running service stale when its checkout moved on, and never without a HEAD to compare', async () => {
    write({ services: [{ name: 'api', repo: 'org/api', port: 8081, start: { command: 'run-api.cmd' } }] });
    let head: string | null = 'aaaa111';
    const env = envs({ gitHead: async () => head });
    await env.act('k', dir, [{ dir: repoDir, repo: 'org/api' }], { action: 'start', service: 'api', confirm: 'run-api.cmd' });
    // It came up outside the app: the port answers now.
    open.add(8081);
    // Nothing moved: the row says nothing.
    expect((await env.status('k', 'c', dir, [{ dir: repoDir, repo: 'org/api' }])).services[0]!.stale).toBeUndefined();
    head = 'bbbb222';
    const stale = (await env.status('k', 'c', dir, [{ dir: repoDir, repo: 'org/api' }])).services[0]!.stale;
    expect(stale?.reason).toBe('the checkout moved on: aaaa111 → bbbb222');
    expect(stale?.since).toBe(new Date(now).toISOString());
    // Unknown is not stale: no git repository means no claim, whatever changed on disk.
    const unknown = envs({ gitHead: async () => null });
    await unknown.act('k', dir, [{ dir: repoDir, repo: 'org/api' }], { action: 'stop', service: 'api', confirm: 'run-api.cmd' });
    await unknown.act('k', dir, [{ dir: repoDir, repo: 'org/api' }], { action: 'start', service: 'api', confirm: 'run-api.cmd' });
    expect((await unknown.status('k', 'c', dir, [{ dir: repoDir, repo: 'org/api' }])).services[0]!.stale).toBeUndefined();
  });

  it('marks a running service stale when the setting it reads changed since it started', async () => {
    fs.writeFileSync(path.join(dir, 'settings.env'), 'API_URL=http://a.test\n');
    write({
      services: [{ name: 'ui', port: 3000, start: { command: 'run-ui.cmd' } }],
      links: [{ from: 'ui', to: 'api', type: 'file', file: 'settings.env', key: 'API_URL', value: 'http://a.test', unlinkValue: 'http://b.test' }],
    });
    const env = envs();
    await env.act('k', dir, [], { action: 'start', service: 'ui', confirm: 'run-ui.cmd' });
    open.add(3000);
    fs.writeFileSync(path.join(dir, 'settings.env'), 'API_URL=http://b.test\n');
    expect((await env.status('k', 'c', dir, [])).services[0]!.stale?.reason).toBe('API_URL changed since it started');
  });

  it('never runs a command the operator was not shown', async () => {
    write({ services: [{ name: 'api', port: 8081, start: { command: 'run-api.cmd' } }] });
    const env = envs();
    await expect(env.act('k', dir, [], { action: 'start', service: 'api' })).rejects.toMatchObject({ status: 409 });
    await expect(env.act('k', dir, [], { action: 'start', service: 'api', confirm: 'calc.exe' })).rejects.toMatchObject({ status: 409 });
    expect((await env.status('k', 'c', dir, [])).services[0]).toMatchObject({ startCommand: 'run-api.cmd' });
  });

  it('an open port with a failing health URL is unhealthy; a started service is starting until it answers or the grace ends', async () => {
    write({ services: [{ name: 'api', port: 8081, health: 'http://localhost:8081/', start: { command: 'run-api.cmd' } }] });
    open.add(8081);
    expect((await envs().status('k', 'c', dir, [])).services[0]!.status).toBe('unhealthy');
    open.clear();
    const env = envs();
    await env.act('k', dir, [], { action: 'start', service: 'api', confirm: 'run-api.cmd' });
    expect((await env.status('k', 'c', dir, [])).services[0]!.status).toBe('starting');
    now += 121_000;
    expect((await env.status('k', 'c', dir, [])).services[0]!.status).toBe('stopped');
  });
});

describe('LocalEnvs.act: only what env.json says, only where it may', () => {
  it('starts a service detached in its declared folder, logging into the env folder; Start all runs `start`', async () => {
    write({
      start: { command: 'start-all.cmd' },
      services: [{ name: 'ui', port: 4200, start: { command: 'npm start', cwd: repoDir } }, { name: 'api', port: 8081 }],
    });
    const env = envs();
    await env.act('k', dir, [{ dir: repoDir, repo: 'org/ui' }], { action: 'start', service: 'ui', confirm: 'npm start' });
    await env.act('k', dir, [{ dir: repoDir, repo: 'org/ui' }], { action: 'start', confirm: 'start-all.cmd' });
    expect(calls).toEqual([`spawn npm start @ ${repoDir} > ui.log`, `spawn start-all.cmd @ ${dir} > start.log`]);
  });

  it('refuses a cwd outside the env folder and the checkouts', async () => {
    write({ services: [{ name: 'ui', port: 4200, start: { command: 'npm start', cwd: repoDir } }] });
    await expect(envs().act('k', dir, [], { action: 'start', service: 'ui', confirm: 'npm start' })).rejects.toThrow(/outside the environment folder/);
    expect(calls).toEqual([]);
  });

  it('refuses what is already running, a remote service, an unknown service and a stop it cannot do', async () => {
    write({ services: [{ name: 'api', port: 8081, start: { command: 'a' } }, { name: 'worker', start: { command: 'w' } }, { name: 'ft', remote: true, url: 'https://ft.example.com/' }] });
    open.add(8081);
    await expect(envs().act('k', dir, [], { action: 'start', service: 'api' })).rejects.toMatchObject({ status: 409 });
    await expect(envs().act('k', dir, [], { action: 'start', service: 'ft' })).rejects.toThrow(/remote deployment/);
    await expect(envs().act('k', dir, [], { action: 'start', service: 'nope' })).rejects.toMatchObject({ status: 404 });
    await expect(envs().act('k', dir, [], { action: 'stop', service: 'worker' })).rejects.toThrow(/how to stop/);
    await expect(envs().act('k', dir, [], { action: 'stop' })).rejects.toThrow(/one service/);
    expect(calls).toEqual([]);
  });

  it('stops by the declared command, else by ending what listens on the port', async () => {
    write({ services: [{ name: 'api', port: 8081, stop: { command: 'stop-api.cmd' } }, { name: 'ui', port: 4200 }] });
    open.add(4200);
    await envs().act('k', dir, [], { action: 'stop', service: 'api', confirm: 'stop-api.cmd' });
    await envs().act('k', dir, [], { action: 'stop', service: 'ui' });
    expect(calls).toEqual([`run stop-api.cmd @ ${dir}`, 'kill 4200']);
  });

  it('link / unlink rewrite a setting file of the env folder', async () => {
    write({ services: [{ name: 'ui' }, { name: 'api' }], links: [{ from: 'ui', to: 'api', file: 'ui.env', key: 'API_URL', value: 'http://localhost:8081', unlinkValue: 'https://dev.example' }] });
    const env = envs();
    expect(await env.act('k', dir, [], { action: 'link', link: 0, from: 'ui', to: 'api' })).toEqual({ restart: 'ui' });
    expect(fs.readFileSync(path.join(dir, 'ui.env'), 'utf8')).toBe('API_URL=http://localhost:8081\n');
    expect((await env.status('k', 'c', dir, [])).links[0]!.status).toBe('linked');
    await env.act('k', dir, [], { action: 'unlink', link: 0, from: 'ui', to: 'api' });
    expect(fs.readFileSync(path.join(dir, 'ui.env'), 'utf8')).toBe('API_URL=https://dev.example\n');
    await expect(env.act('k', dir, [], { action: 'link', link: 0, from: 'ui', to: 'other' })).rejects.toThrow(/changed/);
  });

  it('writes a tracked file in a checkout, but never env.json itself or a cluster link', async () => {
    const tracked = path.join(repoDir, 'src', 'environment.ts');
    const local = path.join(repoDir, '.env.local');
    fs.mkdirSync(path.dirname(tracked), { recursive: true });
    fs.writeFileSync(tracked, "export const env = {\n  api: 'https://dev.example',\n};\n");
    write({
      services: [{ name: 'ui' }, { name: 'api' }],
      links: [
        { from: 'ui', to: 'api', file: tracked, key: 'api', value: 'http://localhost:8081', unlinkValue: 'https://dev.example' },
        { from: 'ui', to: 'api', file: local, key: 'API', value: 'http://localhost:8081' },
        { from: 'api', to: 'ui', file: 'env.json', key: 'x', value: 'y' },
        { from: 'ft-ui', to: 'ft-api', type: 'configmap', namespace: 'ns', configmap: 'ui', key: 'API', value: 'v' },
      ],
    });
    const checkouts = [{ dir: repoDir, repo: 'org/ui' }];
    await envs().act('k', dir, checkouts, { action: 'link', link: 0, from: 'ui', to: 'api' });
    expect(fs.readFileSync(tracked, 'utf8')).toContain("api: 'http://localhost:8081'");
    expect(fs.readFileSync(tracked, 'utf8')).not.toContain('https://dev.example');
    await envs().act('k', dir, checkouts, { action: 'unlink', link: 0, from: 'ui', to: 'api' });
    expect(fs.readFileSync(tracked, 'utf8')).toContain("api: 'https://dev.example'");
    await envs().act('k', dir, checkouts, { action: 'link', link: 1, from: 'ui', to: 'api' });
    expect(fs.readFileSync(local, 'utf8')).toBe('API=http://localhost:8081\n');
    await expect(envs().act('k', dir, checkouts, { action: 'link', link: 2, from: 'api', to: 'ui' })).rejects.toThrow(/env\.json itself/);
    await expect(envs().act('k', dir, checkouts, { action: 'link', link: 3, from: 'ft-ui', to: 'ft-api' })).rejects.toThrow(/approved Feature env cluster action/);
    await expect(envs().act('k', dir, checkouts, { action: 'unlink', link: 1, from: 'ui', to: 'api' })).rejects.toThrow(/no value to go back to/);
  });
});

describe('parseManifest', () => {
  it('reads an env.json the app accepts (a BOM is fine), and refuses one it could not read with the reason', () => {
    const good = parseManifest('\uFEFF{"services":[{"name":"api","port":8081}],"links":[]}');
    expect(good.error).toBeNull();
    expect(good.manifest?.services[0]).toMatchObject({ name: 'api', port: 8081 });
    const bad = parseManifest('{"services": [}');
    expect(bad.manifest).toBeNull();
    expect(bad.error).toMatch(/^env\.json is not valid: /);
    // The schema's own refusal comes through as the reason too.
    const wrong = parseManifest('{"services":"nope"}');
    expect(wrong.manifest).toBeNull();
    expect(wrong.error).toMatch(/^env\.json is not valid: /);
  });
});
