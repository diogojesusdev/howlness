import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { McpPresetInfo, McpPresetInstallResult, McpServerConfig } from '@howlness/protocol';
import { AssetError } from './assets.js';
import { listMcpServers, saveMcpServer } from './mcp.js';
import { npxBinary } from './path-bins.js';

/**
 * The Kubernetes MCP preset: a one-click user entry (`onRequest`) that starts the pinned npm package
 * `kubernetes-mcp-server` through `npx`. Nothing ships with the app and there is no install step: `npx` fetches the
 * package (and this platform's build, about 88 MB) on the first start, so the first session to ask for it may have its
 * tools connect a little after the turn begins; the entry is just configuration, saved offline. Only sessions whose
 * preset or OpenSpec stage lists `kubernetes` get it, and the tools that change the cluster are disabled for every
 * session. `HOWLNESS_KUBERNETES_MCP_BINARY` points the preset at a local program instead of npx (tests, development).
 */
export const KUBERNETES_SERVER_NAME = 'kubernetes';
export const KUBERNETES_SERVER_VERSION = '0.2.0';
/** The launcher the saved entry starts the server with (cross-spawn finds the Windows shim too). */
export const NPX_COMMAND = 'npx';
/** The server has no read-only mode, so the tools that change the cluster are disabled. */
export const KUBERNETES_DISABLED_TOOLS = [
  'pods_delete',
  'pods_exec',
  'pods_run',
  'resources_create_or_update',
  'resources_delete',
  'resources_scale',
];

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

/**
 * The server as it is saved: `npx` starts the pinned package (`-y` skips the download prompt), or the program named by
 * the override (`binary`) instead. The kubeconfig, when one is picked, is the only environment it gets.
 */
export function kubernetesServerConfig(input: { binary?: string | null; kubeconfig?: string | null } = {}): McpServerConfig {
  const binary = input.binary?.trim() || null;
  return {
    type: 'local',
    command: binary ?? NPX_COMMAND,
    args: binary ? [] : ['-y', `kubernetes-mcp-server@${KUBERNETES_SERVER_VERSION}`],
    ...(input.kubeconfig ? { env: { KUBECONFIG: input.kubeconfig } } : {}),
    tools: ['*'],
    onRequest: true,
    disabledTools: [...KUBERNETES_DISABLED_TOOLS],
    description: 'Kubernetes (read-mostly: destructive tools disabled). Attached only to sessions that ask for it.',
  };
}

/** Why the preset cannot be installed on this machine, or null. */
function unavailableReason(binary: string | null): string | null {
  return binary ? null : 'npx is not installed';
}

export function kubernetesPresetInfo(options: {
  binary?: string | null;
  env?: Record<string, string | undefined>;
  home?: string;
  exists?: (file: string) => boolean;
  platform?: string;
} = {}): McpPresetInfo {
  const exists = options.exists ?? fs.existsSync;
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  // The override binary when one is named, else npx: the preset is usable when its launcher is on this machine.
  const binary = options.binary ?? npxBinary(platform, env);
  let configured = false;
  try {
    configured = listMcpServers('').some((server) => server.name === KUBERNETES_SERVER_NAME && server.origin === 'user');
  } catch {
    configured = false;
  }
  return {
    id: KUBERNETES_SERVER_NAME,
    name: 'Kubernetes',
    description: 'Read your cluster from a session (kubernetes-mcp-server through npx, downloaded on first use). The tools that change the cluster are disabled.',
    version: KUBERNETES_SERVER_VERSION,
    installed: !!binary && exists(binary),
    configured,
    binary: binary ?? null,
    disabledTools: [...KUBERNETES_DISABLED_TOOLS],
    kubeconfig: kubeconfigFile(env, options.home ?? os.homedir(), exists),
    unavailable: unavailableReason(binary),
  };
}

/** `HOWLNESS_KUBERNETES_MCP_BINARY` (tests, development) skips npx and uses that program. */
export function kubernetesPresetBinary(): string | null {
  return process.env.HOWLNESS_KUBERNETES_MCP_BINARY?.trim() || null;
}

/**
 * `POST /api/mcp-presets/kubernetes/install`: saves the user-level `kubernetes` entry (`npx -y
 * kubernetes-mcp-server@0.2.0`, `onRequest`, with the destructive tools disabled). `npx` fetches the pinned package on
 * the first start, so installing saves configuration only: nothing is downloaded and the network is not used.
 */
export async function installKubernetesPreset(options: {
  binary?: string | null;
  env?: Record<string, string | undefined>;
  home?: string;
  exists?: (file: string) => boolean;
  platform?: string;
} = {}): Promise<McpPresetInstallResult> {
  const override = kubernetesPresetBinary();
  if (override && !fs.existsSync(override)) {
    throw new AssetError(`HOWLNESS_KUBERNETES_MCP_BINARY names a file that does not exist: ${override}`);
  }
  const before = kubernetesPresetInfo({ ...options, binary: override ?? options.binary });
  if (before.unavailable) throw new AssetError(before.unavailable);
  const server = saveMcpServer({
    name: KUBERNETES_SERVER_NAME,
    config: kubernetesServerConfig({ binary: override ?? options.binary ?? null, kubeconfig: kubeconfigFile(options.env ?? process.env, options.home ?? os.homedir(), options.exists ?? fs.existsSync) }),
    target: 'user',
    preset: 'kubernetes',
    cwd: '',
  });
  return { preset: kubernetesPresetInfo({ ...options, binary: override ?? options.binary }), server };
}

/** Whether a saved command is one of the two places howlness' own earlier installs kept the server's program in. */
function wasShippedPath(command: string): boolean {
  const normalized = command.replace(/\\/g, '/').toLowerCase();
  return /\/tools\/kubernetes-mcp-server\//.test(normalized) || /\/kubernetes-mcp-server-[a-z0-9]+-[a-z0-9]+\//.test(normalized);
}

/**
 * One-time repair at start-up: a `kubernetes` entry an earlier version of the preset wrote for the program it shipped
 * in the app or installed into the data folder (`<dataDir>/tools/kubernetes-mcp-server`) no longer starts once that
 * program is gone. Such an entry (its command is one of those places and no longer exists on disk) is rewritten to the
 * npx config. Any other `kubernetes` entry is left alone: a working copy keeps working, and a hand-made one is the
 * user's (Reinstall on the preset's row replaces it with the npx entry). Returns whether the entry was rewritten.
 */
export function migrateKubernetesPresetEntry(): boolean {
  let server;
  try {
    server = listMcpServers('').find((entry) => entry.name === KUBERNETES_SERVER_NAME && entry.origin === 'user');
  } catch {
    return false;
  }
  if (!server) return false;
  const { command, args } = server.config;
  if (!command || (args?.length ?? 0) > 0 || !wasShippedPath(command) || fs.existsSync(command)) return false;
  saveMcpServer({
    name: KUBERNETES_SERVER_NAME,
    config: kubernetesServerConfig({ kubeconfig: kubeconfigFile() }),
    target: 'user',
    preset: 'kubernetes',
    cwd: '',
  });
  return true;
}
