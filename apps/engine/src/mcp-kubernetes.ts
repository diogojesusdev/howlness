import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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
 * The program the app ships with itself: `kubernetes-mcp-server` is a dependency of the engine, so the payload install
 * (and a source checkout) already holds this machine's build in a `node_modules` on the way up from this file. Returns
 * the binary, or null when nothing ships it (an edition or a checkout without it, an unsupported platform).
 *
 * That is what makes the preset work with no install click and no network: the data folder only gets a copy when the
 * app was built without it (see `ensureKubernetesMcp`).
 */
export function bundledServerBinary(options: {
  from?: string;
  platform?: string;
  arch?: string;
  exists?: (file: string) => boolean;
} = {}): string | null {
  const exists = options.exists ?? fs.existsSync;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  if (!PLATFORMS[platform] || !ARCHS[arch]) return null;
  let dir = options.from ?? path.dirname(fileURLToPath(import.meta.url));
  while (true) {
    const binary = serverBinary(dir, platform, arch);
    if (binary && exists(binary)) return binary;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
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

export const NPM_MISSING = 'npm was not found: howlness looked next to its own Node and on PATH. Install Node.js (nodejs.org) or put npm on PATH, then install again.';

/** Where a Node install keeps npm's script, relative to the folder holding `node` (Windows) or `bin/` (Unix). */
const NPM_CLI = [
  ['node_modules', 'npm', 'bin', 'npm-cli.js'],
  ['..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'],
];

/**
 * npm's own script, found without starting `npm` itself (`npm.cmd` cannot be spawned without a shell on Windows, and a
 * bare `npm` is not there at all under the desktop app, whose Node is Electron's). Looks next to the running binary,
 * next to `HOWLNESS_NODE`, then in every PATH folder that holds `npm`/`npm.cmd`. Null when there is none.
 */
export function findNpmCli(options: {
  execPath?: string;
  env?: Record<string, string | undefined>;
  exists?: (file: string) => boolean;
  platform?: string;
} = {}): string | null {
  const exists = options.exists ?? fs.existsSync;
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  // The given platform picks the path rules and the PATH separator, not the host's: a Windows layout is read the same
  // from macOS or Linux, and a Unix one from Windows, so the search never depends on where the engine happens to run.
  const sep = platform === 'win32' ? path.win32 : path.posix;
  const dirs: string[] = [sep.dirname(options.execPath ?? process.execPath)];
  if (env.HOWLNESS_NODE?.trim()) dirs.push(sep.dirname(env.HOWLNESS_NODE.trim()));
  const names = platform === 'win32' ? ['npm.cmd', 'npm.exe', 'npm'] : ['npm'];
  for (const dir of (env.PATH ?? env.Path ?? '').split(sep.delimiter).filter(Boolean)) {
    if (names.some((name) => exists(sep.join(dir, name)))) dirs.push(dir);
  }
  for (const dir of dirs) {
    for (const relative of NPM_CLI) {
      const file = sep.join(dir, ...relative);
      if (exists(file)) return file;
    }
  }
  return null;
}

function npmCommand(): { command: string; prefix: string[] } {
  const cli = findNpmCli();
  if (!cli) throw new Error(NPM_MISSING);
  // The running binary is Node (or Electron as Node: `exec` adds ELECTRON_RUN_AS_NODE for it).
  return { command: process.execPath, prefix: [cli] };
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
  /** The binary the app ships (`bundledServerBinary`); `null` forces the install path (tests, a build without it). */
  bundle?: string | null;
} = {}): Promise<string | null> {
  const dir = options.dir ?? kubernetesToolsDir();
  const exists = options.exists ?? fs.existsSync;
  const log = options.log ?? (() => undefined);
  const binary = serverBinary(dir, options.platform, options.arch);
  if (!binary) return null;
  if (exists(binary)) return binary;
  // Shipped with the app: no install, no network.
  const bundled = options.bundle !== undefined ? options.bundle : bundledServerBinary({ platform: options.platform, arch: options.arch, exists: options.exists });
  if (bundled) return bundled;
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
  /** The binary the app ships (`bundledServerBinary`); `null` ignores it (tests). */
  bundle?: string | null;
} = {}): McpPresetInfo {
  const exists = options.exists ?? fs.existsSync;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const dir = options.dir ?? kubernetesToolsDir();
  const bundle = options.bundle !== undefined ? options.bundle : bundledServerBinary({ platform, arch, exists: options.exists });
  // The copy the user already has in the data folder wins; else the one the app ships; else the place an install would go.
  const installed = serverBinary(dir, platform, arch);
  const binary = options.binary ?? (installed && exists(installed) ? installed : bundle ?? installed);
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
export function kubernetesPresetBinary(): string | null {
  return process.env.HOWLNESS_KUBERNETES_MCP_BINARY?.trim() || null;
}

/**
 * `POST /api/mcp-presets/kubernetes/install`: installs the server when it is
 * missing and writes the user-level `kubernetes` entry (`onRequest`, with the
 * destructive tools disabled).
 */
export async function installKubernetesPreset(options: { run?: Runner } = {}): Promise<McpPresetInstallResult> {
  const override = kubernetesPresetBinary();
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
    preset: 'kubernetes',
    cwd: '',
  });
  return { preset: kubernetesPresetInfo({ binary: override }), server };
}
