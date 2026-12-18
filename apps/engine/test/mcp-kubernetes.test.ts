import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tempDir } from './helpers/tmp.js';
import {
  installKubernetesPreset,
  KUBERNETES_DISABLED_TOOLS,
  KUBERNETES_SERVER_VERSION,
  kubeconfigFile,
  kubernetesPresetInfo,
  kubernetesServerConfig,
  migrateKubernetesPresetEntry,
  NPX_COMMAND,
} from '../src/mcp-kubernetes.js';
import { npxBinary, uvxOnPath } from '../src/path-bins.js';
import { copilotMcpServers } from '../src/sessions.js';
import { getMcpServer, listMcpServers } from '../src/mcp.js';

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

/** A folder holding a stand-in launcher (`npx`, or `npx.cmd` on Windows) to put on PATH. */
function launcher(name = 'npx'): { dir: string; file: string } {
  const dir = path.join(root, 'bin');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, '');
  return { dir, file };
}

describe('npx and uvx on PATH', () => {
  it('finds npx under its Windows names there, and plain npx elsewhere', () => {
    const cmd = launcher('npx.cmd');
    expect(npxBinary('win32', { PATH: cmd.dir })).toBe(cmd.file);
    expect(npxBinary('win32', { PATH: path.join(root, 'nowhere') })).toBeNull();
    const plain = launcher('npx');
    expect(npxBinary('linux', { PATH: plain.dir })).toBe(plain.file);
    expect(npxBinary('linux', { PATH: path.join(root, 'nowhere') })).toBeNull();
  });

  it('finds uvx the same way', () => {
    const exe = launcher('uvx.exe');
    expect(uvxOnPath('win32', { PATH: exe.dir })).toBe(exe.file);
    const plain = launcher('uvx');
    expect(uvxOnPath('darwin', { PATH: plain.dir })).toBe(plain.file);
    expect(uvxOnPath('linux', { PATH: path.join(root, 'nowhere') })).toBeNull();
  });
});

describe('Kubernetes MCP preset (through npx)', () => {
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

  it('configures an on-request npx server for the pinned version, with the destructive tools disabled', () => {
    const config = kubernetesServerConfig({ kubeconfig: 'k.yaml' });
    expect(config).toMatchObject({
      type: 'local',
      command: NPX_COMMAND,
      args: ['-y', `kubernetes-mcp-server@${KUBERNETES_SERVER_VERSION}`],
      tools: ['*'],
      onRequest: true,
      env: { KUBECONFIG: 'k.yaml' },
    });
    expect(config.args).toEqual(['-y', 'kubernetes-mcp-server@0.2.0']);
    expect(config.disabledTools).toEqual(KUBERNETES_DISABLED_TOOLS);
    expect(KUBERNETES_DISABLED_TOOLS).toEqual(['pods_delete', 'pods_exec', 'pods_run', 'resources_create_or_update', 'resources_delete', 'resources_scale']);
    expect(kubernetesServerConfig({ kubeconfig: null })).not.toHaveProperty('env');
  });

  it('starts the override binary instead of npx when one is named', () => {
    const config = kubernetesServerConfig({ binary: 'C:/tools/kube-mcp.exe', kubeconfig: null });
    expect(config).toMatchObject({ command: 'C:/tools/kube-mcp.exe', args: [], onRequest: true });
    expect(config.disabledTools).toEqual(KUBERNETES_DISABLED_TOOLS);
    expect(kubernetesServerConfig({ binary: '', kubeconfig: null })).toMatchObject({ command: 'npx', args: ['-y', 'kubernetes-mcp-server@0.2.0'] });
  });

  it('reports installed when npx is on PATH, and says what is missing when it is not', () => {
    const { dir, file } = launcher('npx');
    const ready = kubernetesPresetInfo({ platform: 'linux', env: { PATH: dir }, home: root });
    expect(ready).toMatchObject({ id: 'kubernetes', version: '0.2.0', installed: true, configured: false, unavailable: null, kubeconfig: null });
    expect(ready.binary).toBe(file);
    expect(ready.description).toContain('npx');

    const missing = kubernetesPresetInfo({ platform: 'linux', env: { PATH: path.join(root, 'nowhere') }, home: root });
    expect(missing).toMatchObject({ installed: false, configured: false, binary: null, unavailable: 'npx is not installed' });
  });

  it('takes the HOWLNESS_KUBERNETES_MCP_BINARY override as the installed program', () => {
    const binary = path.join(root, 'kube-mcp.exe');
    fs.writeFileSync(binary, '');
    expect(kubernetesPresetInfo({ binary, platform: 'linux', env: { PATH: path.join(root, 'nowhere') }, home: root }))
      .toMatchObject({ installed: true, binary, unavailable: null });
    // Named but gone: not installed, and no launcher problem is reported for a path the user picked.
    expect(kubernetesPresetInfo({ binary: path.join(root, 'gone.exe'), platform: 'linux', env: {}, home: root }))
      .toMatchObject({ installed: false, binary: path.join(root, 'gone.exe'), unavailable: null });
  });

  it('installs by saving the npx entry only: nothing is downloaded and no network is used', async () => {
    const { dir } = launcher('npx');
    const result = await installKubernetesPreset({ platform: 'linux', env: { PATH: dir }, home: root });
    expect(result.preset).toMatchObject({ installed: true, configured: true });
    expect(result.server).toMatchObject({
      name: 'kubernetes', origin: 'user', onRequest: true,
      disabledTools: KUBERNETES_DISABLED_TOOLS,
      config: { command: 'npx', args: ['-y', 'kubernetes-mcp-server@0.2.0'] },
    });
    expect(getMcpServer('', 'kubernetes').config).toMatchObject({ command: 'npx', args: ['-y', 'kubernetes-mcp-server@0.2.0'] });
  });

  it('refuses to install without npx, and with an override that names a missing file', async () => {
    await expect(installKubernetesPreset({ platform: 'linux', env: { PATH: path.join(root, 'nowhere') }, home: root })).rejects.toThrow('npx is not installed');
    process.env.HOWLNESS_KUBERNETES_MCP_BINARY = path.join(root, 'gone.exe');
    await expect(installKubernetesPreset({ platform: 'linux', env: { PATH: launcher('npx').dir }, home: root })).rejects.toThrow(/HOWLNESS_KUBERNETES_MCP_BINARY names a file that does not exist/);
  });

  it('saves the override as the entry and attaches it only to sessions that ask for it', async () => {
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

  it('repairs an entry an earlier version wrote for the program it shipped or installed, once that file is gone', () => {
    const dataMcp = path.join(root, 'data', 'mcp.json');
    const gone = path.join(root, 'data', 'tools', 'kubernetes-mcp-server', 'node_modules', 'kubernetes-mcp-server-windows-amd64', 'bin', 'kubernetes-mcp-server-windows-amd64.exe');
    fs.mkdirSync(path.dirname(dataMcp), { recursive: true });
    fs.writeFileSync(dataMcp, JSON.stringify({ mcpServers: { kubernetes: { command: gone, args: [], onRequest: true, tools: ['*'], disabledTools: KUBERNETES_DISABLED_TOOLS } } }));
    expect(migrateKubernetesPresetEntry()).toBe(true);
    const migrated = listMcpServers('').find((server) => server.name === 'kubernetes');
    expect(migrated?.config).toMatchObject({ command: 'npx', args: ['-y', 'kubernetes-mcp-server@0.2.0'] });
    // Nothing left to repair the second time.
    expect(migrateKubernetesPresetEntry()).toBe(false);
  });

  it('leaves a working copy and a hand-made or unrelated entry alone', () => {
    const dataMcp = path.join(root, 'data', 'mcp.json');
    // A copy of the old program that is still on disk keeps working as it was.
    const present = path.join(root, 'data', 'tools', 'kubernetes-mcp-server', 'node_modules', 'x', 'kubernetes-mcp-server.exe');
    fs.mkdirSync(path.dirname(present), { recursive: true });
    fs.writeFileSync(present, '');
    fs.mkdirSync(path.dirname(dataMcp), { recursive: true });
    fs.writeFileSync(dataMcp, JSON.stringify({ mcpServers: { kubernetes: { command: present, args: [] } } }));
    expect(migrateKubernetesPresetEntry()).toBe(false);
    expect(listMcpServers('').find((server) => server.name === 'kubernetes')?.config.command).toBe(present);

    // A hand-made entry (another program, another name) is the user's: reinstalling the preset replaces it, not a migration.
    fs.writeFileSync(dataMcp, JSON.stringify({ mcpServers: { kubernetes: { command: path.join(root, 'my-kube-mcp.exe'), args: ['--stdio'] }, other: { command: path.join(root, 'tools', 'kubernetes-mcp-server', 'gone.exe') } } }));
    expect(migrateKubernetesPresetEntry()).toBe(false);
    expect(listMcpServers('').find((server) => server.name === 'kubernetes')?.config.command).toBe(path.join(root, 'my-kube-mcp.exe'));
  });
});
