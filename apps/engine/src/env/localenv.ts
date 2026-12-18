import { exec as execShell, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import type {
  LocalEnvActionInput,
  LocalEnvLink,
  LocalEnvService,
  LocalEnvStale,
  LocalEnvStatus,
  LocalServiceStatus,
} from '@howlness/protocol';
import { RUNBOOK_ENVS, runbookSlug, type RunbookEnv } from '@howlness/protocol';
import { exec } from '../exec.js';

/**
 * The local environment of a change (Phase 5.2, port of MAI Workstation's
 * `localEnv.js`): the services of its target repos that run on this machine,
 * and the links between them. The "Local env" stage session describes them in
 * `env.json` in `{env folder}`, next to its RUNBOOK.md. The app never guesses:
 * whether a service runs is probed (its port, its health URL) and whether a
 * link is set is read from the setting file the link names.
 *
 * Safety rules, enforced here and not only in the UI:
 * - commands come only from env.json in the env folder (never from a request);
 * - a command's cwd and a link's file must be inside the env folder or one of
 *   the change's target-repo checkouts;
 * - a Start runs detached, its output in `<env folder>/<service>.log`;
 * - a link writes only a file of the env folder or a file git ignores in a
 *   checkout, so no tracked file of a repo ever changes.
 *
 * Feature-branch deployments in a cluster are `remote: true` services and
 * `type: "configmap"` links. OpenSpec handles its approved cluster links
 * separately; this service still supports the standalone environment reads.
 *
 * A cluster link may name a `check` script: a read-only .ps1, .sh or .js file
 * the Feature env session wrote in the env folder. It prints the key's current
 * value; the app runs it itself (nothing else, nothing outside the env folder)
 * and compares it with `value`, so the state is live without a session.
 *
 * Links nobody declared are guessed from the code (`scanReferences`): service A
 * calls B when A's checkout mentions B by name, and the call is local when it
 * names B's port on localhost. They are hints, shown as detected.
 */

export const MANIFEST = 'env.json';
export const RUNBOOK = 'RUNBOOK.md';
/** The folder of the per-repo runbooks inside an env folder: `runbooks/<repo>.<env>.md`, one per environment. */
export const RUNBOOKS = 'runbooks';
const MAX_BYTES = 256 * 1024;
const START_GRACE_MS = 120_000;
const STOP_TIMEOUT_MS = 60_000;
const CHECK_TTL_MS = 60_000;
const CHECK_TIMEOUT_MS = 30_000;
/** After a failed read (an expired login, no network) it is tried again less often. */
const CHECK_FAILED_TTL_MS = 5 * 60_000;
/** A reading an agent recorded in env.json is only shown as the state for this long; after that only a live reading counts. */
const RECORDED_FRESH_MS = 5 * 60_000;
const SCAN_MAX_FILES = 4000;
const SCAN_MAX_BYTES = 200 * 1024;
const SCAN_TTL_MS = 30_000;
const LOCAL_URL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i;
const REMOTE_URL = /^https?:\/\/[^\s/]+(\/\S*)?$/i;

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const line = (value: unknown): string => text(value).replace(/\s+/g, ' ').slice(0, 500);
const portOf = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 65536 ? value : null);

export interface EnvCommand {
  command: string;
  cwd: string | null;
}

const commandOf = (value: unknown): EnvCommand | null => {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const command = text(raw.command);
  return command ? { command, cwd: text(raw.cwd) || null } : null;
};

export interface ManifestService {
  name: string;
  repo: string | null;
  remote: boolean;
  port: number | null;
  url: string;
  health: string;
  start: EnvCommand | null;
  stop: EnvCommand | null;
  namespace: string;
  deployment: string;
  feature: string;
}

export interface ManifestLink {
  type: 'file' | 'configmap';
  from: string;
  to: string;
  setting: string;
  file: string;
  key: string;
  value: string;
  unlinkValue: string;
  context: string;
  namespace: string;
  configmap: string;
  restart: string;
  state: '' | 'linked' | 'unlinked';
  current: string;
  checkedAt: string;
  /** A read-only script of the env folder that prints the key's current value (cluster links). */
  check: string;
}

export interface EnvManifest {
  start: EnvCommand | null;
  services: ManifestService[];
  links: ManifestLink[];
}

/** env.json, cleaned: throws with the reason when it is not usable. */
export function cleanManifest(data: unknown): EnvManifest {
  if (!data || typeof data !== 'object' || !Array.isArray((data as { services?: unknown }).services)) throw new Error('it needs a "services" list');
  const raw = data as { services: unknown[]; links?: unknown; start?: unknown };
  const names = new Set<string>();
  const services = raw.services.map((item, index): ManifestService => {
    const s = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const name = text(s.name);
    if (!name) throw new Error(`service ${index + 1} has no name`);
    if (names.has(name.toLowerCase())) throw new Error(`two services are named "${name}"`);
    names.add(name.toLowerCase());
    const health = text(s.health);
    const url = text(s.url);
    const base = { name, repo: text(s.repo) || null, namespace: line(s.namespace), deployment: line(s.deployment), feature: line(s.feature) };
    if (s.remote === true) {
      if (health && !REMOTE_URL.test(health)) throw new Error(`the health URL of "${name}" must be an http(s) URL`);
      if (url && !REMOTE_URL.test(url)) throw new Error(`the URL of "${name}" must be an http(s) URL`);
      return { ...base, remote: true, port: null, url: url || health, health: health || url, start: null, stop: null };
    }
    if (health && !LOCAL_URL.test(health)) throw new Error(`the health URL of "${name}" must be on localhost`);
    return {
      ...base,
      remote: false,
      port: portOf(s.port),
      url: LOCAL_URL.test(url) ? url : '',
      health,
      start: commandOf(s.start),
      stop: commandOf(s.stop),
    };
  });
  const links = (Array.isArray(raw.links) ? raw.links : []).map((item, index): ManifestLink => {
    const l = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const state = text(l.state);
    const common = {
      from: text(l.from), to: text(l.to), setting: line(l.setting), key: line(l.key), value: line(l.value), unlinkValue: line(l.unlinkValue),
      context: '', namespace: '', configmap: '', restart: '', state: '' as const, current: '', checkedAt: '', check: '', file: '',
    };
    if (text(l.type) === 'configmap') {
      const link: ManifestLink = {
        ...common,
        type: 'configmap',
        context: text(l.context),
        value: typeof l.value === 'string' ? l.value : '',
        unlinkValue: typeof l.unlinkValue === 'string' ? l.unlinkValue : '',
        namespace: line(l.namespace),
        configmap: line(l.configmap),
        restart: line(l.restart),
        state: state === 'linked' || state === 'unlinked' ? state : '',
        current: line(l.current),
        checkedAt: line(l.checkedAt),
        check: line(l.check),
      };
      if (!link.from || !link.to || !link.namespace || !link.configmap || !link.key || !link.value) {
        throw new Error(`link ${index + 1} needs from, to, namespace, configmap, key and value`);
      }
      return link;
    }
    const link: ManifestLink = { ...common, type: 'file', file: text(l.file), key: text(l.key), value: text(l.value), unlinkValue: text(l.unlinkValue) };
    if (!link.from || !link.to || !link.file || !link.key || !link.value) throw new Error(`link ${index + 1} needs from, to, file, key and value`);
    return link;
  });
  return { start: commandOf(raw.start), services, links };
}

/** env.json and the runbooks of an env folder: the cleaned manifest, or why there is none. `runbooks` are the repos with their own file. */
/**
 * Whether `text` is an env.json the app will read: the manifest it parses to, or the reason it is refused — the same
 * words `readManifest` shows. A file that fails this is never written back over the good one.
 */
export function parseManifest(text: string): { manifest: EnvManifest; error: null } | { manifest: null; error: string } {
  try {
    return { manifest: cleanManifest(JSON.parse(text.replace(/^\uFEFF/, ''))), error: null };
  } catch (error) {
    return { manifest: null, error: `${MANIFEST} is not valid: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export async function readManifest(dir: string): Promise<{ manifest: EnvManifest | null; error: string | null; runbook: boolean; runbooks: string[]; k8sRunbooks: string[] }> {
  const runbook = await fs.stat(path.join(dir, RUNBOOK)).then((stat) => stat.isFile(), () => false);
  const [runbooks, k8sRunbooks] = await Promise.all([listRepoRunbooks(dir, 'local'), listRepoRunbooks(dir, 'k8s')]);
  let raw: string;
  try {
    const stat = await fs.stat(path.join(dir, MANIFEST));
    if (stat.size > MAX_BYTES) return { manifest: null, error: `${MANIFEST} is too large`, runbook, runbooks, k8sRunbooks };
    raw = await fs.readFile(path.join(dir, MANIFEST), 'utf8');
  } catch {
    return { manifest: null, error: null, runbook, runbooks, k8sRunbooks };
  }
  const parsed = parseManifest(raw);
  return { manifest: parsed.manifest, error: parsed.error, runbook, runbooks, k8sRunbooks };
}

/** `{env folder}/runbooks/<repo>.<env>.md`, or null when the repo name leaves no safe file name. */
export function repoRunbookFile(dir: string, repo: unknown, env: RunbookEnv): string | null {
  const slug = runbookSlug(typeof repo === 'string' ? repo : '');
  if (!slug || !RUNBOOK_ENVS.includes(env)) return null;
  const folder = path.resolve(dir, RUNBOOKS);
  const file = path.resolve(folder, `${slug}.${env}.md`);
  // The slug has no separators, but the result is checked anyway: a runbook never lies outside its folder.
  return path.dirname(file) === folder ? file : null;
}

/** The repos that have a runbook of this environment (names without `.<env>.md`), sorted; nothing when the folder is missing. */
export async function listRepoRunbooks(dir: string, env: RunbookEnv): Promise<string[]> {
  const entries = await fs.readdir(path.join(dir, RUNBOOKS), { withFileTypes: true }).catch(() => []);
  const suffix = new RegExp(`\\.${env}\\.md$`, 'i');
  return entries
    .filter((entry) => entry.isFile() && suffix.test(entry.name))
    .map((entry) => entry.name.replace(suffix, ''))
    .sort((a, b) => a.localeCompare(b));
}

/** Does the declared repo ("owner/name", "host/owner/name", "name" or a worktree path) belong to this repo? */
export function sameRepo(declared: string | null | undefined, repo: string | null | undefined): boolean {
  const a = String(declared ?? '').toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '').replace(/\.git$/, '');
  const b = String(repo ?? '').toLowerCase();
  return !!a && !!b && (a === b || b.endsWith(`/${a}`) || a.endsWith(`/${b}`) || a.endsWith(`/${b.split('/').pop()}`));
}

/** A checkout of the change: a target repo's folder on the change's branch. */
export interface EnvCheckout {
  dir: string;
  repo: string;
}

/** What a running service was started from, so a later status read can say whether it has moved on. */
interface StartedFrom {
  /** The checkout it ran in, and its short HEAD then (null when that was not a git repository). */
  checkout: string | null;
  head: string | null;
  /** The setting file it reads, with the value it had then. */
  setting: { file: string; key: string; value: string | null } | null;
  since: string;
}
/** Where the started-from records live: inside the environment folder, next to what it describes. */
const STARTED = 'started-services.json';

const inside = (root: string, file: string) => {
  const rel = path.relative(root, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/**
 * The file a link or a command names: relative to the env folder unless
 * absolute, and always inside the env folder or one of the change's
 * checkouts. Returns the checkout that holds it (null: the env folder).
 */
export function resolveInside(dir: string, checkouts: Array<{ dir: string }>, file: string): { full: string; checkout: string | null } {
  const full = path.resolve(dir, file);
  if (inside(dir, full)) return { full, checkout: null };
  const checkout = checkouts.find((item) => inside(item.dir, full));
  if (!checkout) throw fail(`"${file}" is outside the environment folder and the checkouts of this change`);
  return { full, checkout: checkout.dir };
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const keyLine = (key: string) => new RegExp(`^(\\s*(?:export\\s+)?)${escape(key)}(\\s*[=:]\\s*)(.*)$`);
/** A quoted value, with the comma or semicolon that ends it in code (`'http://x',`), loses both. */
const unquote = (value: string) => {
  const trimmed = value.trim();
  const quoted = /^(['"`])(.*?)\1\s*[,;]?$/.exec(trimmed);
  return (quoted ? quoted[2]! : trimmed).trim();
};
const tidy = (value: string) => unquote(value).replace(/\/+$/, '').toLowerCase();
const QUOTED_LINE = /^\s*['"`]/;

/** Where the value of `key` is: its line (the last when repeated), and the next line when a formatter moved a quoted value there. */
function locate(lines: string[], key: string): { at: number; value: number; onNext: boolean } | null {
  const re = keyLine(key);
  let at = -1;
  lines.forEach((entry, index) => {
    if (!/^\s*[#!;]/.test(entry) && re.test(entry)) at = index;
  });
  if (at < 0) return null;
  const onNext = !re.exec(lines[at]!)![3]!.trim() && QUOTED_LINE.test(lines[at + 1] ?? '');
  return { at, value: onNext ? at + 1 : at, onNext };
}

/** The value of a `key=value` (dotenv, properties), `key: value` (flat yaml) or `key: 'value',` (a TS object) line, or null. */
export function readSetting(content: string, key: string): string | null {
  const lines = content.split(/\r?\n/);
  const found = locate(lines, key);
  if (!found) return null;
  return unquote(found.onNext ? lines[found.value]! : keyLine(key).exec(lines[found.at]!)![3]!);
}

/** The content with `key` set to `value`, keeping its quotes and closing comma; a new `key=value` line when absent. */
export function writeSetting(content: string, key: string, value: string): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const found = locate(lines, key);
  if (found) {
    const match = keyLine(key).exec(lines[found.at]!)!;
    const old = found.onNext ? lines[found.value]! : match[3]!;
    const quote = /^\s*(['"`])/.exec(old)?.[1] ?? '';
    const tail = quote ? (/[,;]\s*$/.exec(old)?.[0].trim() ?? '') : '';
    const next = `${quote}${value}${quote}${tail}`;
    if (found.onNext) lines[found.value] = `${/^\s*/.exec(old)![0]}${next}`;
    else lines[found.at] = `${match[1]}${key}${match[2]}${next}`;
    return lines.join(eol);
  }
  const body = content.replace(/(\r?\n)*$/, '');
  return `${body}${body ? eol : ''}${key}=${value}${eol}`;
}

/** Whether a file link is set: the key's value is the linked value. */
export function linkState(content: string | null, link: { key: string; value: string }): { status: 'linked' | 'unlinked'; detail: string } {
  if (content === null) return { status: 'unlinked', detail: 'the setting file does not exist yet' };
  const current = readSetting(content, link.key);
  if (current === null) return { status: 'unlinked', detail: `${link.key} is not set` };
  return tidy(current) === tidy(link.value)
    ? { status: 'linked', detail: `${link.key} = ${link.value}` }
    : { status: 'unlinked', detail: `${link.key} = ${current}` };
}

/** The process ids listening on a port, from `netstat -ano -p TCP` (any Windows language: a listener's foreign address ends in ":0"). */
export function netstatPids(output: string, port: number): number[] {
  const pids = new Set<number>();
  for (const entry of String(output).split(/\r?\n/)) {
    const match = /^\s*TCP\s+\S+:(\d+)\s+\S+:0\s+\S+\s+(\d+)\s*$/i.exec(entry);
    if (match && Number(match[1]) === port && Number(match[2]) > 0) pids.add(Number(match[2]));
  }
  return [...pids];
}

const logName = (name: string) => `${name.replace(/[^\w.-]+/g, '_')}.log`;

/** What the env needs from the machine; tests replace the parts that touch processes and the network. */
export interface LocalEnvDeps {
  portOpen: (port: number) => Promise<boolean>;
  healthy: (url: string) => Promise<boolean>;
  /** Starts a shell command detached, its output appended to `log`. */
  spawnDetached: (command: string, cwd: string, log: string) => Promise<void>;
  /** Runs a shell command to its end (a declared stop command). */
  runCommand: (command: string, cwd: string) => Promise<{ code: number; output: string }>;
  /** Ends what listens on a port (no stop command declared). */
  killPort: (port: number) => Promise<void>;
  /** Runs a check script of the env folder (a .ps1, .sh or .js file) without a shell, to its end or the time limit. */
  runScript: (file: string, cwd: string, timeoutMs: number) => Promise<{ code: number | null; stdout: string; stderr: string }>;
  /** Runs a read-only kubectl command to its end or the time limit (a null code means it timed out). */
  kubectl: (args: string[], timeoutMs: number) => Promise<{ code: number | null; stdout: string; stderr: string }>;
  /** The short HEAD of a checkout, or null when it is not a git repository (then a service is never called stale). */
  gitHead?: (dir: string) => Promise<string | null>;
  now: () => number;
}

function tcpOpen(port: number, host: string, timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

export const portOpen = async (port: number): Promise<boolean> => (await tcpOpen(port, '127.0.0.1')) || (await tcpOpen(port, '::1'));

async function healthy(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2500), redirect: 'manual' });
    return response.status < 500;
  } catch {
    return false;
  }
}

async function spawnDetached(command: string, cwd: string, log: string): Promise<void> {
  const handle = await fs.open(log, 'a');
  try {
    await handle.write(`\n--- ${new Date().toISOString()} ${command}\n`);
    // On Windows a detached cmd.exe (DETACHED_PROCESS) starts console programs such as node.exe without
    // running them: keep it attached and unref it. Windows does not end a child with its parent.
    const detached = process.platform !== 'win32';
    const child = spawn(command, { cwd, shell: true, detached, windowsHide: true, stdio: ['ignore', handle.fd, handle.fd] });
    child.on('error', () => undefined);
    child.unref();
  } finally {
    await handle.close();
  }
}

function runCommand(command: string, cwd: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    execShell(command, { cwd, timeout: STOP_TIMEOUT_MS, windowsHide: true }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
      resolve({ code, output: String(stderr || stdout || error?.message || '').trim() });
    });
  });
}

async function killPort(port: number): Promise<void> {
  let pids: number[];
  if (process.platform === 'win32') {
    pids = netstatPids((await exec('netstat', ['-ano', '-p', 'TCP'], { timeoutMs: 15_000 })).stdout, port);
  } else {
    const out = await exec('lsof', ['-t', `-iTCP:${port}`, '-sTCP:LISTEN'], { timeoutMs: 15_000 });
    pids = [...new Set(out.stdout.split(/\s+/).map(Number).filter((pid) => pid > 0))];
  }
  pids = pids.filter((pid) => pid !== process.pid);
  for (const pid of pids) {
    if (process.platform === 'win32') await exec('taskkill', ['/PID', String(pid), '/T', '/F'], { timeoutMs: 15_000 });
    else {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        // already gone
      }
    }
  }
  for (let attempt = 0; attempt < 10 && pids.length > 0 && (await portOpen(port)); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 300));
}

/** How a check script runs, by its extension; null when it is not a kind the app runs. */
export function scriptRunner(file: string): [string, string[]] | null {
  switch (path.extname(file).toLowerCase()) {
    case '.ps1': return process.platform === 'win32'
      ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file]]
      : ['pwsh', ['-NoProfile', '-NonInteractive', '-File', file]];
    case '.sh': return ['bash', [file]];
    case '.js': case '.mjs': case '.cjs': return [process.execPath, [file]];
    default: return null;
  }
}

async function runScript(file: string, cwd: string, timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const runner = scriptRunner(file);
  if (!runner) return { code: -1, stdout: '', stderr: `${path.basename(file)} must be a .ps1, .sh or .js file` };
  const result = await exec(runner[0], runner[1], { cwd, timeoutMs });
  return { code: result.killed ? null : result.code, stdout: result.stdout, stderr: result.stderr };
}

async function runKubectl(args: string[], timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const result = await exec('kubectl', args, { timeoutMs });
  return { code: result.killed ? null : result.code, stdout: result.stdout, stderr: result.stderr };
}

/** The short HEAD of a checkout, or null when it is not a git repository: then a service is never called stale. */
const gitHead = async (cwd: string): Promise<string | null> => {
  const result = await exec('git', ['rev-parse', '--short', 'HEAD'], { cwd }).catch(() => null);
  const value = result?.stdout?.trim() ?? '';
  return result?.code === 0 && value ? value : null;
};

export const DEFAULT_LOCAL_ENV_DEPS: LocalEnvDeps = { portOpen, healthy, spawnDetached, runCommand, killPort, runScript, kubectl: runKubectl, gitHead, now: () => Date.now() };

/** The last reading of a cluster link: the value it found, or why it failed, and when. `note` says what was not verified. */
export interface CheckResult {
  current?: string;
  error?: string;
  note?: string;
  at: string;
}

export type CheckIssue = 'login' | 'tool' | 'network' | 'other';

/** Why a cluster reading failed, from the message kubectl or the check script gave. */
export function checkIssueOf(message: string): CheckIssue {
  if (/\bENOENT\b|is not recognized|command not found/i.test(message)) return 'tool';
  if (/\b40[13]\b|unauthori[sz]ed|forbidden|oauth|oidc|\btoken\b|not logged in|log ?in\b|credentials|expired/i.test(message)) return 'login';
  if (/timed out|timeout|no such host|dial tcp|unreachable|connection (?:refused|reset)|\bTLS\b|\bEOF\b|proxyconnect/i.test(message)) return 'network';
  return 'other';
}

const CHECK_HINTS: Record<CheckIssue, string> = {
  login: ' Log in to the cluster again, then retry.',
  tool: ' kubectl was not found: install it or add it to the PATH, then retry.',
  network: ' Check the VPN or the network, then retry.',
  other: '',
};

/** kubectl's log noise (`E1214 16:02:33 46008 memcache.go:265] "Unhandled Error" err=<`) dropped and repeated lines kept once. */
function kubectlMessage(raw: string): string {
  const lines = raw
    .replace(/^[EWI]\d{4} [\d:.]+\s+\d+ \S+\]\s*(?:"Unhandled Error" err=<)?/gm, '')
    .split(/\r?\n/)
    .map((entry) => entry.trim().replace(/^couldn't get current server API group list: Get "[^"]*": /, ''))
    .filter((entry) => entry && entry !== '>' && entry !== 'Response:');
  return [...new Set(lines)].join(' ');
}

const WORKLOAD = /^(?:deployment|statefulset|daemonset)\/[A-Za-z0-9][A-Za-z0-9.-]*$/;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const KUBECTL_TIMEOUT_MS = 20_000;

/**
 * The app's own read of a cluster link, used when the link has no check
 * script. Read-only: it reads the ConfigMap, then the variable the running
 * pods really have (an env var is read when the pod starts, so a right
 * ConfigMap does not mean a linked service). Never rejects.
 */
export async function readClusterLink(link: Pick<ManifestLink, 'namespace' | 'configmap' | 'key' | 'restart'>, deps: Pick<LocalEnvDeps, 'kubectl' | 'now'> = DEFAULT_LOCAL_ENV_DEPS): Promise<CheckResult> {
  const at = new Date(deps.now()).toISOString();
  try {
    const map = await deps.kubectl(['get', 'configmap', link.configmap, '-n', link.namespace, '-o', 'json', '--request-timeout=15s'], KUBECTL_TIMEOUT_MS);
    if (map.code !== 0) throw new Error(map.code === null ? `kubectl timed out after ${KUBECTL_TIMEOUT_MS / 1000}s` : line(kubectlMessage(map.stderr || map.stdout)) || `kubectl exited with ${map.code}`);
    const data = (JSON.parse(map.stdout) as { data?: Record<string, unknown> }).data ?? {};
    if (typeof data[link.key] !== 'string') throw new Error(`the ConfigMap ${link.namespace}/${link.configmap} has no key ${link.key}`);
    const mapped = (data[link.key] as string).trim();
    if (!WORKLOAD.test(link.restart) || !ENV_NAME.test(link.key)) return { current: line(mapped), at, note: 'the running pods were not checked (no workload to read)' };
    const pod = await deps.kubectl(['exec', '-n', link.namespace, link.restart, '--', 'printenv', link.key], KUBECTL_TIMEOUT_MS);
    const running = pod.code === 0 ? pod.stdout.split(/\r?\n/).map((entry) => entry.trim()).find(Boolean) : undefined;
    if (running === undefined) return { current: line(mapped), at, note: `the running pods were not checked (${pod.code === null ? 'timed out' : line(pod.stderr || pod.stdout) || `exit ${pod.code}`})` };
    return { current: line(running), at, note: tidy(running) === tidy(mapped) ? undefined : `the ConfigMap says ${line(mapped)} but the running pods have another value: restart ${link.restart}` };
  } catch (error) {
    return { error: line(error instanceof Error ? error.message : String(error)), at };
  }
}

/**
 * Runs the check script of a cluster link: a .ps1, .sh or .js file inside the
 * env folder that prints the current value of the setting (first line of
 * stdout) and exits 0. Never rejects.
 */
export async function runCheckScript(dir: string, script: string, deps: Pick<LocalEnvDeps, 'runScript' | 'now'> = DEFAULT_LOCAL_ENV_DEPS, timeoutMs = CHECK_TIMEOUT_MS): Promise<CheckResult> {
  const at = new Date(deps.now()).toISOString();
  try {
    const full = path.resolve(dir, script);
    if (!inside(dir, full) || full === path.resolve(dir)) throw new Error(`${script} is outside the environment folder`);
    if (!scriptRunner(full)) throw new Error(`${script} must be a .ps1, .sh or .js file`);
    if (!(await fs.stat(full).then((stat) => stat.isFile(), () => false))) throw new Error(`${script} does not exist`);
    const result = await deps.runScript(full, dir, timeoutMs);
    if (result.code !== 0) throw new Error(result.code === null ? `timed out after ${timeoutMs / 1000}s` : line(result.stderr || result.stdout) || `exited with ${result.code}`);
    const current = result.stdout.split(/\r?\n/).map((entry) => entry.trim()).find(Boolean);
    if (!current) throw new Error('printed nothing');
    return { current: line(current), at };
  } catch (error) {
    return { error: line(error instanceof Error ? error.message : String(error)), at };
  }
}

// ---- Links guessed from the code ---------------------------------------------------------------------------------------

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'target', 'out', '.angular', '.gradle', '.idea', 'coverage', 'assets', 'logs', '.next', '.cache']);
const SCAN_EXT = /\.(?:ts|tsx|js|mjs|cjs|json|ya?ml|properties|env|conf|toml|html|ps1|sh|bat|cmd|java|kt|xml|gradle)$|^\.env/i;

const nameVariants = (name: string): string[] => {
  const words = name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) return [];
  return [...new Set([words.join('-'), words.join('_'), words.join(''), words.map((word, index) => (index ? word[0]!.toUpperCase() + word.slice(1) : word)).join('')])];
};

export interface ScanTarget {
  key: string;
  name: string;
  port: number | null;
}

/** The first file that names a target, and the first that names its address on localhost. */
export type ScanHits = Record<string, { mention: string | null; local: string | null }>;

/** Scans the text files under `root` once for every target. Bounded: skips build folders, big files and stops after 4000 files. */
export async function scanReferences(root: string, targets: ScanTarget[], options: { skip?: (file: string) => boolean; depth?: number } = {}): Promise<ScanHits> {
  const found: ScanHits = Object.fromEntries(targets.map((target) => [target.key, { mention: null, local: null }]));
  const patterns = targets.map((target) => ({
    key: target.key,
    name: new RegExp(nameVariants(target.name).map(escape).join('|'), 'i'),
    local: target.port ? new RegExp(`(?:localhost|127\\.0\\.0\\.1|\\[::1\\]):${target.port}(?!\\d)`, 'i') : null,
  }));
  const maxDepth = options.depth ?? Infinity;
  const queue: Array<[string, number]> = [[root, 0]];
  let files = 0;
  while (queue.length && files < SCAN_MAX_FILES) {
    const [current, level] = queue.pop()!;
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (level < maxDepth && !SKIP_DIRS.has(entry.name.toLowerCase())) queue.push([full, level + 1]);
        continue;
      }
      if (!entry.isFile() || !SCAN_EXT.test(entry.name) || options.skip?.(entry.name)) continue;
      files += 1;
      let content: string;
      try {
        if ((await fs.stat(full)).size > SCAN_MAX_BYTES) continue;
        content = await fs.readFile(full, 'utf8');
      } catch {
        continue;
      }
      for (const pattern of patterns) {
        const hit = found[pattern.key]!;
        if (!hit.mention && pattern.name.test(content)) hit.mention = full;
        if (!hit.local && pattern.local?.test(content)) hit.local = full;
      }
    }
  }
  return found;
}

/** The state of an environment as short text for an agent (a snapshot). Empty when there is nothing to say. */
export function localEnvText(status: LocalEnvStatus | null): string {
  if (!status) return '';
  if (!status.manifest) {
    return status.error ? `Local environment: ${status.error}` : 'Local environment: not set up yet (the "Local env" stage writes env.json).';
  }
  const one = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
  const services = status.services.map((service) => `- ${[
    service.name,
    service.remote ? `remote${service.feature ? ` (${service.feature})` : ''}` : service.repo,
    service.port ? `port ${service.port}` : null,
    service.status,
    service.url,
  ].filter(Boolean).join(' · ')}`);
  const links = status.links.map((link) => `- ${link.from} → ${link.to}${link.setting ? ` (${one(link.setting)})` : ''}${link.type === 'configmap' ? ' [cluster setting]' : ''}: `
    + `${link.status === 'linked' ? 'linked' : link.status === 'unlinked' ? 'not linked' : 'unknown'}${link.detail ? ` · ${one(link.detail)}` : ''}`);
  return [
    'Local environment (the services of this change\'s repos that run on this machine; a snapshot, so it may have changed since):',
    services.length ? services.join('\n') : '- no services described',
    links.length ? `Links between services:\n${links.join('\n')}` : null,
    `Files: ${path.join(status.dir, MANIFEST)}. `
      + `Runbooks, one per repo and environment, are in ${path.join(status.dir, RUNBOOKS)}${path.sep}: <repo>.local.md (Local Env: how to start, stop and link that repo's services) and `
      + '<repo>.k8s.md (K8S Env: its feature deployment in the cluster, and how to link it). '
      + `${runbookList(status) || 'None are written yet'}. When the user means "the runbook" of a repo, they mean the one of the environment tab they have open: ask only if that is unclear. `
      + 'Read the runbook before changing how a repo runs, and keep it right when you change that; the user can also edit them. '
      + 'The user starts, stops and links services in the OpenSpec panel\'s Local Env and K8S Env tabs.',
  ].filter(Boolean).join('\n');
}

/** The runbook files that exist, as `api.local.md, api.k8s.md`; empty when there are none. */
const runbookList = (status: LocalEnvStatus): string => {
  const names = [...status.runbooks.map((name) => `${name}.local.md`), ...status.k8sRunbooks.map((name) => `${name}.k8s.md`)];
  return names.length ? `Written so far: ${names.join(', ')}` : '';
};

/** Probes and acts on the environments of changes. One instance per engine: it remembers what it started. */
export class LocalEnvs {
  #deps: LocalEnvDeps;
  /** When a service was started, by `<key>|<service>`: it shows "starting" until it answers or the grace ends. */
  #starting = new Map<string, number>();
  #scans = new Map<string, { at: number; value: { env: ScanHits | null; byService: Record<string, ScanHits> } }>();
  #checks = new Map<string, { result: CheckResult | null; finished: number; running: Promise<void> | null }>();

  constructor(deps: Partial<LocalEnvDeps> = {}) {
    this.#deps = { ...DEFAULT_LOCAL_ENV_DEPS, ...deps };
  }

  async #running(service: ManifestService): Promise<boolean> {
    if (service.port && !(await this.#deps.portOpen(service.port))) return false;
    return service.health ? this.#deps.healthy(service.health) : !!service.port;
  }

  async #service(key: string, dir: string, manifest: EnvManifest, service: ManifestService, checkouts: EnvCheckout[]): Promise<LocalEnvService> {
    const base = {
      name: service.name,
      namespace: service.namespace || null,
      deployment: service.deployment || null,
      feature: service.feature || null,
    };
    if (service.remote) {
      let status: LocalServiceStatus = 'unknown';
      let detail = 'no URL to check';
      if (service.health) {
        status = (await this.#deps.healthy(service.health)) ? 'running' : 'stopped';
        detail = status === 'running' ? `${service.health} answers` : `${service.health} does not answer`;
      }
      return { ...base, repo: service.repo, remote: true, port: null, url: service.url, status, detail, canStart: false, canStop: false, startCommand: null, stopCommand: null, stopsByPort: false, log: null };
    }
    let status: LocalServiceStatus = 'unknown';
    let detail = 'no port or health URL to check';
    if (service.port || service.health) {
      const open = service.port ? await this.#deps.portOpen(service.port) : true;
      if (!open) {
        status = 'stopped';
        detail = `nothing listens on port ${service.port}`;
      } else if (service.health) {
        status = (await this.#deps.healthy(service.health)) ? 'running' : 'unhealthy';
        detail = status === 'running' ? `${service.health} answers` : `${service.health} does not answer well`;
      } else {
        status = 'running';
        detail = `port ${service.port} is open`;
      }
    }
    const startKey = `${key}|${service.name}`;
    if (status === 'running' || status === 'unhealthy') this.#starting.delete(startKey);
    else if (status === 'stopped' && this.#deps.now() - (this.#starting.get(startKey) ?? 0) < START_GRACE_MS) {
      status = 'starting';
      detail = 'started, not answering yet';
    }
    const log = path.join(dir, logName(service.name));
    const hasLog = await fs.stat(log).then((stat) => stat.isFile(), () => false);
    // A running service says whether the code or the setting it started from has moved on. Nothing restarts it: the row
    // offers Reload and the user decides.
    const stale = status === 'running' || status === 'unhealthy'
      ? await this.#staleOf(dir, checkouts, (await this.#startedFrom(dir))[service.name] ?? null)
      : null;
    return {
      ...base,
      repo: checkouts.find((checkout) => sameRepo(service.repo, checkout.repo))?.repo ?? service.repo,
      remote: false,
      port: service.port,
      url: service.url || (service.port ? `http://localhost:${service.port}` : ''),
      status,
      detail,
      canStart: !!(service.start ?? manifest.start),
      canStop: !!(service.stop || service.port),
      startCommand: (service.start ?? manifest.start)?.command ?? null,
      stopCommand: service.stop?.command ?? null,
      stopsByPort: !service.stop && !!service.port,
      log: hasLog ? log : null,
      ...(stale ? { stale } : {}),
    };
  }

  async #link(key: string, dir: string, checkouts: EnvCheckout[], link: ManifestLink, id: number, services: LocalEnvService[], clusterChecks: boolean): Promise<LocalEnvLink> {
    const from = services.find((service) => service.name.toLowerCase() === link.from.toLowerCase());
    const to = services.find((service) => service.name.toLowerCase() === link.to.toLowerCase());
    const item = {
      id,
      type: link.type,
      from: link.from,
      to: link.to,
      setting: link.setting || link.key,
      key: link.key,
      value: link.value,
      unlinkValue: link.unlinkValue || null,
      repo: from?.repo ?? null,
      canUnlink: !!link.unlinkValue,
      toRemote: !!to?.remote,
      namespace: link.namespace || null,
      configmap: link.configmap || null,
      checkedAt: link.checkedAt || null,
      auto: false,
      hasCheck: false,
      checkFailed: false,
    };
    if (link.type === 'configmap') {
      const live = clusterChecks ? await this.#checkLink(key, dir, id, link) : null;
      const recordedAge = link.checkedAt && Date.parse(link.checkedAt) ? this.#deps.now() - Date.parse(link.checkedAt) : Infinity;
      const recorded = link.state && recordedAge <= RECORDED_FRESH_MS ? { state: link.state, current: link.current, at: link.checkedAt } : null;
      const read = live?.current !== undefined
        ? { state: tidy(live.current) === tidy(link.value) ? 'linked' as const : 'unlinked' as const, current: live.current, at: live.at }
        : null;
      const known = read ?? (live?.error ? null : recorded);
      const lastRecorded = link.state ? ` Last recorded by a session: ${link.state === 'linked' ? 'linked' : 'not linked'}${link.checkedAt ? ` at ${link.checkedAt}` : ''}.` : '';
      let detail: string;
      if (known) {
        detail = `${link.key} = ${known.current || (known.state === 'linked' ? link.value : link.unlinkValue || '?')} in ${link.namespace}/${link.configmap}${known.at ? ` (read ${known.at})` : ''}${read && live?.note ? ` · ${live.note}` : ''}`;
      } else if (live?.error) {
        detail = `cannot read the cluster now (${live.error}): the state is unknown, it may have changed since.${CHECK_HINTS[checkIssueOf(live.error)]}${lastRecorded}`;
      } else {
        detail = clusterChecks ? `reading the cluster…${lastRecorded}` : `not verified by the app.${lastRecorded}`;
      }
      return { ...item, checkedAt: known?.at || null, file: null, status: known?.state || 'unknown', detail, canToggle: false, hasCheck: clusterChecks, checkFailed: !!live?.error, checkIssue: live?.error ? checkIssueOf(live.error) : null };
    }
    try {
      const { full } = resolveInside(dir, checkouts, link.file);
      const content = await fs.readFile(full, 'utf8').catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
      return { ...item, file: full, ...linkState(content, link), canToggle: true };
    } catch (error) {
      return { ...item, file: link.file, status: 'unknown', detail: error instanceof Error ? error.message : String(error), canToggle: false };
    }
  }

  /**
   * The environment of a change: its services (probed now) and its links (read
   * from their files). `key` names the change (scope and change), `dir` is its
   * env folder, `checkouts` its target repos' folders on the change's branch.
   */
  async status(key: string, change: string, dir: string, checkouts: EnvCheckout[], options: { links?: boolean; clusterChecks?: boolean; description?: Awaited<ReturnType<typeof readManifest>> } = {}): Promise<LocalEnvStatus> {
    const { manifest, error, runbook, runbooks, k8sRunbooks } = options.description ?? await readManifest(dir);
    const base: LocalEnvStatus = { change, dir, manifest: !!manifest, error, runbook, runbooks, k8sRunbooks, canStartAll: false, startAllCommand: null, services: [], links: [] };
    if (!manifest) return base;
    base.canStartAll = !!manifest.start;
    base.startAllCommand = manifest.start?.command ?? null;
    base.services = await Promise.all(manifest.services.map((service) => this.#service(key, dir, manifest, service, checkouts)));
    if (options.links === false) return base;
    base.links = await Promise.all(manifest.links.map((link, id) => this.#link(key, dir, checkouts, link, id, base.services, options.clusterChecks !== false)));
    base.links.push(...(await this.#detectedLinks(key, dir, checkouts, manifest, base.services, base.links)));
    return base;
  }

  /** Links nobody declared, read from the code (see `scanReferences`). Cached a short while: the scan reads files. */
  async #detectedLinks(key: string, dir: string, checkouts: EnvCheckout[], manifest: EnvManifest, services: LocalEnvService[], declared: LocalEnvLink[]): Promise<LocalEnvLink[]> {
    const local = manifest.services.filter((service) => !service.remote);
    if (local.length < 2) return [];
    const cacheKey = `${key}|${local.map((service) => `${service.name}:${service.port ?? ''}:${service.repo ?? ''}`).join(',')}`;
    const cached = this.#scans.get(cacheKey);
    let scan = cached && this.#deps.now() - cached.at < SCAN_TTL_MS ? cached.value : null;
    if (!scan) {
      scan = { env: null, byService: {} };
      try {
        const targets = (from: string): ScanTarget[] => local.filter((service) => service.name !== from).map((service) => ({ key: service.name, name: service.name, port: service.port }));
        await Promise.all(local.map(async (service) => {
          const root = checkouts.find((checkout) => sameRepo(service.repo, checkout.repo))?.dir
            ?? (service.repo ? checkouts.find((checkout) => inside(checkout.dir, path.resolve(service.repo!)))?.dir : undefined);
          if (root) scan!.byService[service.name] = await scanReferences(root, targets(service.name));
        }));
        const ports = local.filter((service) => service.port).map((service) => ({ key: service.name, name: service.name, port: service.port }));
        scan.env = await scanReferences(dir, ports, { depth: 0, skip: (file) => file === MANIFEST || /^secrets|\.log$|\.pid$/i.test(file) });
      } catch {
        scan = { env: null, byService: {} };
      }
      this.#scans.set(cacheKey, { at: this.#deps.now(), value: scan });
    }
    const rel = (file: string | null | undefined) => (file
      ? (checkouts.map((checkout) => (inside(checkout.dir, file) ? path.relative(checkout.dir, file) : null)).find(Boolean) ?? path.relative(dir, file)).replace(/\\/g, '/')
      : '');
    const links: LocalEnvLink[] = [];
    const running = services.filter((service) => !service.remote);
    for (const from of running) {
      for (const to of running) {
        if (from.name === to.name || declared.some((link) => link.from.toLowerCase() === from.name.toLowerCase() && link.to.toLowerCase() === to.name.toLowerCase())) continue;
        const found = scan.byService[from.name]?.[to.name];
        if (!found || (!found.mention && !found.local)) continue;
        const routed = scan.env?.[to.name]?.local;
        const address = `localhost${to.port ? `:${to.port}` : ''}`;
        const item: LocalEnvLink = {
          id: `auto:${from.name}>${to.name}`, type: 'file', from: from.name, to: to.name, setting: 'detected in the code', key: '', value: '', unlinkValue: null, file: null,
          repo: from.repo, status: 'unknown', detail: '', canToggle: false, canUnlink: false, toRemote: false, namespace: null, configmap: null, checkedAt: null,
          auto: true, hasCheck: false, checkFailed: false,
        };
        if (found.local) links.push({ ...item, status: 'linked', detail: `${rel(found.local)} names ${to.name} on ${address}` });
        else if (routed) links.push({ ...item, status: 'linked', detail: `${rel(routed)} sends the calls to ${to.name} on ${address}` });
        else links.push({ ...item, status: 'unlinked', detail: `${rel(found.mention)} refers to ${to.name}, nothing points it to ${address}` });
      }
    }
    return links;
  }

  /**
   * The last live reading of a cluster link: its check script when it names
   * one, otherwise the app's own read-only kubectl read. A run older than
   * CHECK_TTL_MS (CHECK_FAILED_TTL_MS after a failure, or made for another
   * recorded reading) starts in the background: the status never waits for
   * the cluster. `force` waits for a fresh run. Null while there is none.
   */
  #checkLink(key: string, dir: string, id: number, link: ManifestLink, options: { force?: boolean } = {}): Promise<CheckResult | null> {
    const entryKey = `${key}|${id}|${link.check}|${link.value}|${link.checkedAt}`;
    let entry = this.#checks.get(entryKey);
    const ttl = entry?.result?.error ? CHECK_FAILED_TTL_MS : CHECK_TTL_MS;
    const stale = !entry || (!entry.running && this.#deps.now() - entry.finished > ttl);
    if (stale || (options.force && !entry!.running)) {
      const next: { result: CheckResult | null; finished: number; running: Promise<void> | null } = entry ?? { result: null, finished: 0, running: null };
      next.running = (link.check ? runCheckScript(dir, link.check, this.#deps) : readClusterLink(link, this.#deps)).then((result) => {
        next.result = result;
        next.finished = this.#deps.now();
        next.running = null;
      });
      this.#checks.set(entryKey, next);
      entry = next;
    }
    const current = entry!;
    return options.force ? current.running!.then(() => current.result) : Promise.resolve(current.result);
  }

  /** Start, stop, link or unlink, only as env.json says. Throws 400/404/409 with the reason. */
  async act(key: string, dir: string, checkouts: EnvCheckout[], body: Partial<LocalEnvActionInput>): Promise<{ restart: string | null }> {
    const { manifest, error } = await readManifest(dir);
    if (!manifest) throw fail(error ?? 'There is no environment description (env.json) yet: run the Local env stage', 409);
    const action = String(body.action ?? '');
    if (action === 'start' || action === 'stop') {
      await this.#startStop(key, dir, checkouts, manifest, action, body.service, body.confirm);
      return { restart: null };
    }
    if (action === 'link' || action === 'unlink') return this.#setLink(dir, checkouts, manifest, action, body);
    if (action === 'check') {
      await Promise.all(manifest.links.map((link, id) => (link.type === 'configmap' ? this.#checkLink(key, dir, id, link, { force: true }) : null)));
      return { restart: null };
    }
    throw fail('Unknown action');
  }

  async #startStop(key: string, dir: string, checkouts: EnvCheckout[], manifest: EnvManifest, action: 'start' | 'stop', name: unknown, confirm?: unknown): Promise<void> {
    const all = name === undefined || name === null || name === '';
    const service = all ? null : manifest.services.find((item) => item.name.toLowerCase() === String(name).toLowerCase()) ?? null;
    if (!all && !service) throw fail(`There is no service "${String(name)}"`, 404);
    if (action === 'stop' && !service) throw fail('Stop one service at a time');
    if (service?.remote) throw fail(`${service.name} is a remote deployment: the app does not start or stop it`);
    if (action === 'start' && service && (await this.#running(service))) throw fail(`${service.name} already runs`, 409);
    const spec = action === 'start' ? (service?.start ?? manifest.start) : service?.stop ?? null;
    if (action === 'stop' && !spec && service?.port) {
      await this.#deps.killPort(service.port);
      this.#starting.delete(`${key}|${service.name}`);
      await this.#forgetStarted(dir, service.name);
      return;
    }
    if (!spec) throw fail(action === 'start' ? 'env.json says nothing about how to start it' : 'env.json says nothing about how to stop it');
    // env.json is written by the agent, so the command is never run unless the operator was shown this exact text.
    if (confirm !== spec.command) throw fail('env.json changed since you looked at it: reload the environment and review the command before running it', 409);
    const cwd = spec.cwd ? resolveInside(dir, checkouts, spec.cwd).full : dir;
    const isDir = await fs.stat(cwd).then((stat) => stat.isDirectory(), () => false);
    if (!isDir) throw fail(`The folder ${cwd} does not exist`, 409);
    if (action === 'stop') {
      const result = await this.#deps.runCommand(spec.command, cwd);
      if (result.code !== 0) throw fail(`Stop failed: ${result.output.slice(-300) || `exit ${result.code}`}`, 500);
      this.#starting.delete(`${key}|${service!.name}`);
      await this.#forgetStarted(dir, service!.name);
      return;
    }
    await fs.mkdir(dir, { recursive: true });
    await this.#deps.spawnDetached(spec.command, cwd, path.join(dir, logName(service?.name ?? 'start')));
    const now = this.#deps.now();
    const started = service ? [service] : manifest.services.filter((entry) => !entry.remote);
    for (const item of started) this.#starting.set(`${key}|${item.name}`, now);
    await this.#rememberStarted(dir, checkouts, manifest, started);
  }

  /** Keeps, next to the environment, what each service was started from: its checkout's HEAD and the setting it reads. */
  async #rememberStarted(dir: string, checkouts: EnvCheckout[], manifest: EnvManifest, started: ManifestService[]): Promise<void> {
    const records = await this.#startedFrom(dir);
    const since = new Date(this.#deps.now()).toISOString();
    for (const item of started) {
      const checkout = item.repo ? checkouts.find((entry) => entry.repo === item.repo)?.dir ?? null : null;
      const head = checkout && this.#deps.gitHead ? await this.#deps.gitHead(checkout).catch(() => null) : null;
      records[item.name] = { checkout, head, setting: await this.#settingOf(dir, checkouts, manifest, item), since };
    }
    await fs.writeFile(path.join(dir, STARTED), JSON.stringify(records), 'utf8').catch(() => undefined);
  }

  /** The first setting file this service reads (a file link that starts from it), with its value right now. */
  async #settingOf(dir: string, checkouts: EnvCheckout[], manifest: EnvManifest, service: ManifestService): Promise<StartedFrom['setting']> {
    const link = manifest.links.find((item) => item.type === 'file' && item.from.toLowerCase() === service.name.toLowerCase());
    if (!link) return null;
    try {
      const { full } = resolveInside(dir, checkouts, link.file);
      const content = await fs.readFile(full, 'utf8').catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
      return { file: full, key: link.key, value: readSetting(content ?? '', link.key) };
    } catch {
      return null;
    }
  }

  async #startedFrom(dir: string): Promise<Record<string, StartedFrom>> {
    const text = await fs.readFile(path.join(dir, STARTED), 'utf8').catch(() => null);
    if (!text) return {};
    try {
      const data = JSON.parse(text) as Record<string, StartedFrom>;
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch {
      return {};
    }
  }

  async #forgetStarted(dir: string, name: string): Promise<void> {
    const records = await this.#startedFrom(dir);
    if (!(name in records)) return;
    delete records[name];
    await fs.writeFile(path.join(dir, STARTED), JSON.stringify(records), 'utf8').catch(() => undefined);
  }

  /**
   * Whether the service has moved on since it started: its checkout's HEAD changed, or the setting it reads no longer
   * says what it did. Nothing is claimed without a record and a HEAD: unknown is not stale.
   */
  async #staleOf(dir: string, checkouts: EnvCheckout[], record: StartedFrom | null): Promise<LocalEnvStale | null> {
    if (!record) return null;
    const head = record.checkout && this.#deps.gitHead ? await this.#deps.gitHead(record.checkout).catch(() => null) : null;
    if (record.head && head && record.head !== head) {
      return { reason: `the checkout moved on: ${record.head} → ${head}`, since: record.since };
    }
    const setting = record.setting;
    if (setting) {
      const content = await fs.readFile(setting.file, 'utf8').catch(() => null);
      if (content === null) return { reason: `${setting.key} is gone from the setting file since it started`, since: record.since };
      if (readSetting(content, setting.key) !== setting.value) {
        return { reason: `${setting.key} changed since it started`, since: record.since };
      }
    }
    return null;
  }

  async #setLink(dir: string, checkouts: EnvCheckout[], manifest: EnvManifest, action: 'link' | 'unlink', body: Partial<LocalEnvActionInput>): Promise<{ restart: string | null }> {
    const link = manifest.links[Number(body.link)];
    if (!link || link.from.toLowerCase() !== String(body.from ?? '').toLowerCase() || link.to.toLowerCase() !== String(body.to ?? '').toLowerCase()) {
      throw fail('That link changed: reload the environment', 409);
    }
    if (link.type === 'configmap') throw fail('Use its approved Feature env cluster action to change this setting.');
    if (action === 'unlink' && !link.unlinkValue) throw fail('This link has no value to go back to');
    const { full } = resolveInside(dir, checkouts, link.file);
    if (path.resolve(full) === path.resolve(dir, MANIFEST)) throw fail(`A link cannot write ${MANIFEST} itself`);
    const content = await fs.readFile(full, 'utf8').catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' ? '' : Promise.reject(error)));
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, writeSetting(content, link.key, action === 'link' ? link.value : link.unlinkValue), 'utf8');
    return { restart: link.from };
  }
}
