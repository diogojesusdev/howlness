import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import {
  bundledServerBinary,
  ensureKubernetesMcp,
  findNpmCli,
  NPM_MISSING,
  installKubernetesPreset,
  KUBERNETES_DISABLED_TOOLS,
  kubeconfigFile,
  kubernetesPresetInfo,
  kubernetesServerConfig,
  serverBinary,
  type Runner,
} from '../src/mcp-kubernetes.js';
import { copilotMcpServers } from '../src/sessions.js';

let root = '';
let cwd = '';

beforeEach(() => {
  root = tempDir('mcp-kube-');
  cwd = path.join(root, 'repo');
  fs.mkdirSync(cwd, { recursive: true });
  process.env.HOWLNESS_DATA_DIR = path.join(root, 'data');
});

afterEach(() => {
  delete process.env.HOWLNESS_DATA_DIR;
  delete process.env.HOWLNESS_KUBERNETES_MCP_BINARY;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('Kubernetes MCP preset', () => {
  it('finds the program the npm package ships for each platform', () => {
    const dir = path.join('x', 'tools');
    expect(serverBinary(dir, 'win32', 'x64')).toBe(path.join(dir, 'node_modules', 'kubernetes-mcp-server-windows-amd64', 'bin', 'kubernetes-mcp-server-windows-amd64.exe'));
    expect(serverBinary(dir, 'darwin', 'arm64')).toBe(path.join(dir, 'node_modules', 'kubernetes-mcp-server-darwin-arm64', 'bin', 'kubernetes-mcp-server-darwin-arm64'));
    expect(serverBinary(dir, 'linux', 'x64')).toBe(path.join(dir, 'node_modules', 'kubernetes-mcp-server-linux-amd64', 'bin', 'kubernetes-mcp-server-linux-amd64'));
    expect(serverBinary(dir, 'linux', 'ia32')).toBeNull();
    expect(serverBinary(dir, 'aix', 'x64')).toBeNull();
  });

  it('picks one kubeconfig: HOWLNESS_KUBECONFIG, then KUBECONFIG, then ~/.kube/config', () => {
    const home = path.join('h');
    const homeConfig = path.join(home, '.kube', 'config');
    const exists = (file: string) => file === homeConfig;
    const kubeconfig = ['a.yaml', 'b.yaml'].join(path.delimiter);
    expect(kubeconfigFile({ HOWLNESS_KUBECONFIG: 'own.yaml', KUBECONFIG: kubeconfig }, home, exists)).toBe('own.yaml');
    expect(kubeconfigFile({ KUBECONFIG: kubeconfig }, home, exists)).toBe('a.yaml');
    expect(kubeconfigFile({}, home, exists)).toBe(homeConfig);
    expect(kubeconfigFile({}, home, () => false)).toBeNull();
  });

  it('configures an on-request server with the destructive tools disabled', () => {
    const config = kubernetesServerConfig({ binary: 'kube.exe', kubeconfig: 'k.yaml' });
    expect(config).toMatchObject({ type: 'local', command: 'kube.exe', args: [], tools: ['*'], onRequest: true, env: { KUBECONFIG: 'k.yaml' } });
    expect(config.disabledTools).toEqual(KUBERNETES_DISABLED_TOOLS);
    expect(KUBERNETES_DISABLED_TOOLS).toEqual(['pods_delete', 'pods_exec', 'pods_run', 'resources_create_or_update', 'resources_delete', 'resources_scale']);
    expect(kubernetesServerConfig({ binary: 'kube.exe', kubeconfig: null })).not.toHaveProperty('env');
  });

  it('installs the pinned package with the injected runner', async () => {
    const dir = path.join(root, 'tools');
    const binary = serverBinary(dir, 'linux', 'x64')!;
    const run = vi.fn<Runner>(async () => {
      fs.mkdirSync(path.dirname(binary), { recursive: true });
      fs.writeFileSync(binary, '');
      return { code: 0, stdout: '', stderr: '' };
    });
    expect(await ensureKubernetesMcp({ dir, run, bundle: null, platform: 'linux', arch: 'x64' })).toBe(binary);
    expect(run).toHaveBeenCalledTimes(1);
    const args = run.mock.calls[0]![1].join(' ');
    expect(args).toContain(`install kubernetes-mcp-server@0.2.0 --prefix ${dir}`);

    // Already installed: nothing runs.
    expect(await ensureKubernetesMcp({ dir, run, bundle: null, platform: 'linux', arch: 'x64' })).toBe(binary);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('uses the program the app ships, without starting npm at all', async () => {
    const dir = path.join(root, 'tools');
    const shipped = path.join(root, 'app', 'node_modules', 'kubernetes-mcp-server-linux-amd64', 'bin', 'kubernetes-mcp-server-linux-amd64');
    fs.mkdirSync(path.dirname(shipped), { recursive: true });
    fs.writeFileSync(shipped, '');
    const never = vi.fn<Runner>();
    expect(await ensureKubernetesMcp({ dir, run: never, bundle: shipped, platform: 'linux', arch: 'x64' })).toBe(shipped);
    expect(never).not.toHaveBeenCalled();
    // And the nearest node_modules on the way up from the engine holds it: this is how the payload finds its own copy.
    expect(bundledServerBinary({ from: path.join(root, 'app', 'engine'), platform: 'linux', arch: 'x64', exists: (file) => file === shipped })).toBe(shipped);
    expect(bundledServerBinary({ from: root, platform: 'aix', arch: 'x64' })).toBeNull();
  });

  it('returns null when the install fails or leaves no program', async () => {
    const dir = path.join(root, 'tools');
    const logs: string[] = [];
    const failing: Runner = async () => ({ code: 1, stdout: '', stderr: 'npm ERR! offline\nmore' });
    expect(await ensureKubernetesMcp({ dir, run: failing, bundle: null, log: (text) => logs.push(text), platform: 'linux', arch: 'x64' })).toBeNull();
    expect(logs.at(-1)).toContain('npm ERR! offline');
    const silent: Runner = async () => ({ code: 0, stdout: '', stderr: '' });
    expect(await ensureKubernetesMcp({ dir, run: silent, bundle: null, platform: 'linux', arch: 'x64' })).toBeNull();
    const never = vi.fn<Runner>();
    expect(await ensureKubernetesMcp({ dir, run: never, bundle: null, platform: 'aix', arch: 'x64' })).toBeNull();
    expect(never).not.toHaveBeenCalled();
  });

  it('reports install state and refuses an unsupported platform', () => {
    const info = kubernetesPresetInfo({ dir: path.join(root, 'tools'), platform: 'linux', arch: 'x64', bundle: null, env: {}, home: root });
    expect(info).toMatchObject({ id: 'kubernetes', version: '0.2.0', installed: false, configured: false, unavailable: null, kubeconfig: null });
    // The build shipped with the app counts as installed: nothing has to be fetched before the first session.
    const shipped = path.join(root, 'app', 'node_modules', 'kubernetes-mcp-server-linux-amd64', 'bin', 'kubernetes-mcp-server-linux-amd64');
    fs.mkdirSync(path.dirname(shipped), { recursive: true });
    fs.writeFileSync(shipped, '');
    expect(kubernetesPresetInfo({ dir: path.join(root, 'tools'), platform: 'linux', arch: 'x64', bundle: shipped, env: {}, home: root }))
      .toMatchObject({ installed: true, binary: shipped });
    expect(kubernetesPresetInfo({ platform: 'aix', arch: 'x64' }).unavailable).toMatch(/aix/);
  });

  it('saves the user entry and attaches it only to sessions that ask for it', async () => {
    const binary = path.join(root, 'kube-mcp.exe');
    fs.writeFileSync(binary, '');
    process.env.HOWLNESS_KUBERNETES_MCP_BINARY = binary;
    const result = await installKubernetesPreset();
    expect(result.preset).toMatchObject({ installed: true, configured: true, binary });
    expect(result.server).toMatchObject({ name: 'kubernetes', origin: 'user', onRequest: true, disabledTools: KUBERNETES_DISABLED_TOOLS });

    expect(copilotMcpServers(cwd).map((server) => server.name)).toEqual([]);
    const asked = copilotMcpServers(cwd, ['kubernetes']);
    expect(asked).toEqual([expect.objectContaining({ name: 'kubernetes', command: binary, args: [] })]);
  });
});

describe('finding npm', () => {
  const cli = (dir: string) => path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js');

  it('finds the script next to a plain Node binary', () => {
    const dir = path.join('C:', 'node');
    const found = findNpmCli({ execPath: path.join(dir, 'node.exe'), env: { PATH: '' }, exists: (file) => file === cli(dir) });
    expect(found).toBe(cli(dir));
  });

  it('finds it through an npm.cmd on PATH when the running binary is Electron (no npm beside it)', () => {
    // A real Windows PATH and Windows layout, written out: the platform decides the separator, never the host running
    // the test (path.delimiter would be ':' on macOS and Linux and split this into nonsense).
    const electron = 'C:\\Apps\\howlness\\howlness.exe';
    const script = 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js';
    const found = findNpmCli({
      execPath: electron,
      env: { PATH: 'C:\\Windows;C:\\Program Files\\nodejs' },
      platform: 'win32',
      exists: (file) => file === 'C:\\Program Files\\nodejs\\npm.cmd' || file === script,
    });
    expect(found).toBe(script);
  });

  it('finds the Unix layout, with npm under ../lib next to bin/', () => {
    const script = '/usr/lib/node_modules/npm/bin/npm-cli.js';
    const found = findNpmCli({ execPath: '/usr/bin/node', env: {}, platform: 'linux', exists: (file) => file === script });
    expect(found).toBe(script);
  });

  it('reads a Unix PATH and layout from the given platform, whatever the host', () => {
    const found = findNpmCli({
      execPath: '/usr/local/bin/electron',
      env: { PATH: '/usr/bin:/usr/local/bin:/opt/node/bin' },
      platform: 'linux',
      exists: (file) => file === '/opt/node/bin/npm' || file === '/opt/node/lib/node_modules/npm/bin/npm-cli.js',
    });
    expect(found).toBe('/opt/node/lib/node_modules/npm/bin/npm-cli.js');
  });

  it('finds a macOS Homebrew layout when asked for darwin from another host', () => {
    const found = findNpmCli({
      execPath: '/opt/homebrew/bin/electron',
      env: { PATH: '/usr/bin:/bin' },
      platform: 'darwin',
      exists: (file) => file === '/opt/homebrew/lib/node_modules/npm/bin/npm-cli.js',
    });
    expect(found).toBe('/opt/homebrew/lib/node_modules/npm/bin/npm-cli.js');
  });

  it('returns null when there is no npm, and the install says what is missing', async () => {
    expect(findNpmCli({ execPath: 'C:\\x\\app.exe', env: { PATH: '' }, exists: () => false })).toBeNull();
    expect(NPM_MISSING).toMatch(/Install Node\.js/);
  });
});
