import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { McpPresetInfo, McpPresetInstallResult, McpServerConfig } from '@howlness/protocol';
import { AssetError } from './assets.js';
import { exec } from './exec.js';
import { listMcpServers, saveMcpServer } from './mcp.js';
import { paths } from './paths.js';

/**
 * The Kubernetes MCP preset: a one-click install of the pinned npm package
 * `kubernetes-mcp-server` into the data folder, saved as an `onRequest` user
 * entry. Only sessions whose preset or OpenSpec stage lists `kubernetes` get it,
 * and the tools that change the cluster are disabled for every session.
 *
 * The program is started directly (not through `npx`): going through npx makes
 * it start slowly enough for clients to give up on the server.
 */
export const KUBERNETES_SERVER_NAME = 'kubernetes';
export const KUBERNETES_SERVER_VERSION = '0.2.0';
/** The server has no read-only mode, so the tools that change the cluster are disabled. */
export const KUBERNETES_DISABLED_TOOLS = [
  'pods_delete',
  'pods_exec',
  'pods_run',
  'resources_create_or_update',
  'resources_delete',
  'resources_scale',
];

const PLATFORMS: Partial<Record<string, string>> = { win32: 'windows', darwin: 'darwin', linux: 'linux' };
const ARCHS: Partial<Record<string, string>> = { x64: 'amd64', arm64: 'arm64' };

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export type Runner = (command: string, args: string[], options: { timeoutMs: number }) => Promise<RunResult>;

export function kubernetesToolsDir(): string {
  return path.join(paths.root(), 'tools', 'kubernetes-mcp-server');
}

/** The program the npm package ships for this machine, or null when the platform is not supported. */
export function serverBinary(dir: string, platform: string = process.platform, arch: string = process.arch): string | null {
  const system = PLATFORMS[platform];
  const cpu = ARCHS[arch];
  if (!system || !cpu) return null;
  const pkg = `kubernetes-mcp-server-${system}-${cpu}`;
  return path.join(dir, 'node_modules', pkg, 'bin', `${pkg}${platform === 'win32' ? '.exe' : ''}`);
}

/**
 * The one kubeconfig the server reads (it parses every listed file at start):
 * `HOWLNESS_KUBECONFIG`, else the first path of `KUBECONFIG`, else
 * `~/.kube/config` when it exists, else none (the server's own default).
 */
export function kubeconfigFile(
  env: Record<string, string | undefined> = process.env,
  home: string = os.homedir(),
  exists: (file: string) => boolean = fs.existsSync,
): string | null {
  const own = env.HOWLNESS_KUBECONFIG?.trim();
  if (own) return own;
  const first = env.KUBECONFIG?.split(path.delimiter).map((entry) => entry.trim()).find(Boolean);
  if (first) return first;
  const file = path.join(home, '.kube', 'config');
  return exists(file) ? file : null;
}

export function kubernetesServerConfig(input: { binary: string; kubeconfig?: string | null }): McpServerConfig {
  return {
    type: 'local',
    command: input.binary,
    args: [],
    ...(input.kubeconfig ? { env: { KUBECONFIG: input.kubeconfig } } : {}),
    tools: ['*'],
    onRequest: true,
    disabledTools: [...KUBERNETES_DISABLED_TOOLS],
    description: 'Kubernetes (read-mostly: destructive tools disabled). Attached only to sessions that ask for it.',
  };
}

/** Node ships npm next to itself; `npm.cmd` cannot start without a shell on Windows. */
function npmCommand(): { command: string; prefix: string[] } {
  const base = path.dirname(process.execPath);
  const cli = [
    path.join(base, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(base, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ].find((file) => fs.existsSync(file));
  return cli ? { command: process.execPath, prefix: [cli] } : { command: 'npm', prefix: [] };
}

const defaultRunner: Runner = (command, args, options) => exec(command, args, { timeoutMs: options.timeoutMs });

/**
 * Installs the pinned server once. Resolves to the program's path, or null when
 * it is not available (unsupported platform, no npm, offline).
 */
export async function ensureKubernetesMcp(options: {
  dir?: string;
  run?: Runner;
  exists?: (file: string) => boolean;
  log?: (text: string) => void;
  platform?: string;
  arch?: string;
} = {}): Promise<string | null> {
  const dir = options.dir ?? kubernetesToolsDir();
  const exists = options.exists ?? fs.existsSync;
  const log = options.log ?? (() => undefined);
  const binary = serverBinary(dir, options.platform, options.arch);
  if (!binary) return null;
  if (exists(binary)) return binary;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const npm = npmCommand();
    const run = options.run ?? defaultRunner;
    const result = await run(npm.command, [
      ...npm.prefix,
      'install',
      `kubernetes-mcp-server@${KUBERNETES_SERVER_VERSION}`,
      '--prefix',
      dir,
      '--no-save',
      '--no-audit',
      '--no-fund',
      '--loglevel=error',
    ], { timeoutMs: 180_000 });
    if (result.code !== 0 || !exists(binary)) {
      throw new Error((result.stderr || result.stdout || `npm exited with ${result.code}`).trim().split('\n')[0]);
    }
    log(`Kubernetes MCP server ${KUBERNETES_SERVER_VERSION} installed`);
    return binary;
  } catch (error) {
    log(`Kubernetes MCP server could not be installed: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/** Why the preset cannot be installed on this machine, or null. */
function unavailableReason(platform: string, arch: string): string | null {
  return serverBinary('', platform, arch) ? null : `kubernetes-mcp-server has no build for ${platform}/${arch}.`;
}

export function kubernetesPresetInfo(options: {
  dir?: string;
  binary?: string | null;
  env?: Record<string, string | undefined>;
  home?: string;
  exists?: (file: string) => boolean;
  platform?: string;
  arch?: string;
} = {}): McpPresetInfo {
  const exists = options.exists ?? fs.existsSync;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const binary = options.binary ?? serverBinary(options.dir ?? kubernetesToolsDir(), platform, arch);
  const unavailable = options.binary ? null : unavailableReason(platform, arch);
  let configured = false;
  try {
    configured = listMcpServers('').some((server) => server.name === KUBERNETES_SERVER_NAME && server.origin === 'user');
  } catch {
    configured = false;
  }
  return {
    id: KUBERNETES_SERVER_NAME,
    name: 'Kubernetes',
    description: 'Read your cluster from a session (kubernetes-mcp-server). The tools that change the cluster are disabled.',
    version: KUBERNETES_SERVER_VERSION,
    installed: !!binary && exists(binary),
    configured,
    binary: binary ?? null,
    disabledTools: [...KUBERNETES_DISABLED_TOOLS],
    kubeconfig: kubeconfigFile(options.env ?? process.env, options.home ?? os.homedir(), exists),
    unavailable,
  };
}

/** `HOWLNESS_KUBERNETES_MCP_BINARY` (tests, development) skips the install and uses that program. */
function binaryOverride(): string | null {
  return process.env.HOWLNESS_KUBERNETES_MCP_BINARY?.trim() || null;
}

/** `GET /api/mcp-presets`. */
export function mcpPresets(): McpPresetInfo[] {
  return [kubernetesPresetInfo({ binary: binaryOverride() })];
}

/**
 * `POST /api/mcp-presets/kubernetes/install`: installs the server when it is
 * missing and writes the user-level `kubernetes` entry (`onRequest`, with the
 * destructive tools disabled).
 */
export async function installKubernetesPreset(options: { run?: Runner } = {}): Promise<McpPresetInstallResult> {
  const override = binaryOverride();
  if (override && !fs.existsSync(override)) {
    throw new AssetError(`HOWLNESS_KUBERNETES_MCP_BINARY names a file that does not exist: ${override}`);
  }
  const before = kubernetesPresetInfo({ binary: override });
  if (before.unavailable) throw new AssetError(before.unavailable);
  let failure = '';
  const binary = override ?? await ensureKubernetesMcp({
    run: options.run,
    log: (text) => {
      failure = text;
      console.error(`[mcp] ${text}`);
    },
  });
  if (!binary) throw new AssetError(failure || 'kubernetes-mcp-server could not be installed.', 502);
  const server = saveMcpServer({
    name: KUBERNETES_SERVER_NAME,
    config: kubernetesServerConfig({ binary, kubeconfig: kubeconfigFile() }),
    target: 'user',
    cwd: '',
  });
  return { preset: kubernetesPresetInfo({ binary: override }), server };
}
