/**
 * What the CLI tools tab shows about each tool, found on the machine: is it installed (where, which version), can it
 * act as someone (the kubeconfig's contexts, the AWS profiles, the GitHub accounts), and how to install it when it is
 * missing. Nothing here reads or returns a credential: only names and kinds ("SSO", "access keys").
 *
 * Detection runs the tools only for local, quick answers (`--version`, `kubectl config get-contexts`, `gh auth
 * status`); it never calls AWS or a cluster.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CliToolIdentity, CliToolInstallInfo, CliToolInstallState, CliToolSetting, CliToolStatus } from '@howlness/protocol';
import { CLI_TOOLS, cliToolMode, resolveAllowedIdentities, usesDefaultIdentity, type CliToolDef } from './cli-tools.js';
import { exec } from './exec.js';

// ---------- finding a program ----------

/** Folders installers put programs in that a running process's PATH may not have yet (an install changes PATH for new processes only). */
export function extraBinDirs(platform: string = process.platform, env: Record<string, string | undefined> = process.env): string[] {
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA ?? '';
    const programFiles = env.ProgramFiles ?? 'C:\\Program Files';
    return [
      path.join(local, 'Microsoft', 'WinGet', 'Links'),
      path.join(local, 'Microsoft', 'WindowsApps'),
      path.join(programFiles, 'GitHub CLI'),
      path.join(programFiles, 'Amazon', 'AWSCLIV2'),
      path.join(programFiles, 'Git', 'cmd'),
      path.join(programFiles, 'Kubernetes', 'Minikube'),
    ].filter((dir) => path.isAbsolute(dir));
  }
  if (platform === 'darwin') return ['/opt/homebrew/bin', '/usr/local/bin'];
  return ['/home/linuxbrew/.linuxbrew/bin', '/usr/local/bin', '/snap/bin'];
}

/** The program's full path: PATH first, then the folders installers use. Null when it is not there. */
export function findBinary(
  binary: string,
  options: { env?: Record<string, string | undefined>; platform?: string; exists?: (file: string) => boolean } = {},
): string | null {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  // lstat, not stat: the Windows app-execution aliases (winget.exe) are reparse points that stat cannot follow.
  const exists = options.exists ?? ((file: string) => {
    try {
      const entry = fs.lstatSync(file);
      return entry.isFile() || entry.isSymbolicLink();
    } catch {
      return false;
    }
  });
  const names = platform === 'win32'
    ? (env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean).map((ext) => `${binary}${ext.toLowerCase()}`).concat(binary)
    : [binary];
  const dirs = [...(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean), ...extraBinDirs(platform, env)];
  for (const dir of dirs) {
    for (const name of names) {
      const file = path.join(dir, name);
      if (exists(file)) return file;
    }
  }
  return null;
}

// ---------- reading what each tool knows ----------

/** The AWS profiles in `~/.aws/config` and `~/.aws/credentials`, by name and kind. Keys and tokens are never read out. */
export function parseAwsProfiles(configText: string, credentialsText: string): CliToolIdentity[] {
  const profiles = new Map<string, Set<string>>();
  const note = (name: string, kind: string) => {
    if (!profiles.has(name)) profiles.set(name, new Set());
    if (kind) profiles.get(name)!.add(kind);
  };
  const scan = (text: string, isConfig: boolean) => {
    let current: string | null = null;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#') || line.startsWith(';')) continue;
      const section = /^\[(.+)\]$/.exec(line);
      if (section) {
        const title = section[1]!.trim();
        if (isConfig && /^(sso-session|services)\b/.test(title)) current = null;
        else current = isConfig ? title.replace(/^profile\s+/, '') : title;
        if (current) note(current, '');
        continue;
      }
      if (!current) continue;
      const key = line.split('=')[0]!.trim().toLowerCase();
      if (key === 'sso_session' || key === 'sso_start_url') note(current, 'SSO');
      else if (key === 'role_arn') note(current, 'role');
      else if (key === 'credential_process') note(current, 'credential process');
      else if (key === 'aws_access_key_id') note(current, 'access keys');
    }
  };
  scan(configText, true);
  scan(credentialsText, false);
  return [...profiles.entries()].map(([id, kinds]) => ({ id, label: id, ...(kinds.size ? { detail: [...kinds].join(', ') } : {}) }));
}

/** The accounts `gh auth status` lists, and which one is active. */
export function parseGhStatus(text: string): { accounts: Array<{ host: string; user: string }>; active: string | null } {
  const accounts: Array<{ host: string; user: string }> = [];
  let active: string | null = null;
  let last: string | null = null;
  for (const line of text.split(/\r?\n/)) {
    const login = /Logged in to (\S+) (?:account|as) (\S+)/.exec(line);
    if (login) {
      accounts.push({ host: login[1]!, user: login[2]! });
      last = login[2]!;
    }
    if (/Active account:\s*true/i.test(line) && last) active = last;
  }
  if (!active && accounts.length === 1) active = accounts[0]!.user;
  return { accounts, active };
}

const toolEnv = () => ({ ...process.env, NO_COLOR: '1', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', AWS_PAGER: '' });

async function run(file: string, args: string[], timeoutMs = 10_000): Promise<{ ok: boolean; out: string }> {
  const result = await exec(file, args, { timeoutMs, env: toolEnv() });
  return { ok: result.code === 0, out: `${result.stdout}\n${result.stderr}`.trim() };
}

const firstLine = (text: string) => text.split(/\r?\n/).find((line) => line.trim())?.trim() ?? '';

async function versionOf(def: CliToolDef, file: string): Promise<string | undefined> {
  if (def.id === 'kubectl') {
    const json = await run(file, ['version', '--client', '-o', 'json']);
    const match = /"gitVersion"\s*:\s*"([^"]+)"/.exec(json.out);
    if (match) return match[1];
    const text = await run(file, ['version', '--client']);
    return /v\d+\.\d+\.\d+\S*/.exec(text.out)?.[0];
  }
  const text = await run(file, ['--version']);
  if (!text.ok) return undefined;
  const line = firstLine(text.out);
  const found = /(\d+\.\d+(?:\.\d+)?\S*)/.exec(line);
  return found?.[1] ?? (line || undefined);
}

interface Found {
  auth: CliToolStatus['auth'];
  authSummary: string;
  identities: CliToolIdentity[];
  current: string | null;
}

async function authOf(def: CliToolDef, file: string, home: string): Promise<Found> {
  switch (def.id) {
    case 'kubectl': {
      const list = await run(file, ['config', 'get-contexts', '-o', 'name']);
      const names = list.ok ? list.out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) : [];
      const current = (await run(file, ['config', 'current-context'])).out;
      const now = names.includes(current) ? current : null;
      return {
        auth: names.length ? 'ok' : 'none',
        authSummary: names.length ? `${names.length} context${names.length === 1 ? '' : 's'}${now ? `, current ${now}` : ''}` : 'no kubeconfig contexts found',
        identities: names.map((id) => ({ id, label: id })),
        current: now,
      };
    }
    case 'aws': {
      const read = (name: string) => {
        try {
          return fs.readFileSync(path.join(home, '.aws', name), 'utf8');
        } catch {
          return '';
        }
      };
      const identities = parseAwsProfiles(read('config'), read('credentials'));
      const fromEnv = !!(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY);
      const profile = process.env.AWS_PROFILE?.trim();
      const current = profile && identities.some((item) => item.id === profile) ? profile : identities.some((item) => item.id === 'default') ? 'default' : identities[0]?.id ?? null;
      const kinds = [...new Set(identities.flatMap((item) => item.detail?.split(', ') ?? []))];
      return {
        auth: identities.length || fromEnv ? 'ok' : 'none',
        authSummary: identities.length
          ? `${identities.length} profile${identities.length === 1 ? '' : 's'}${kinds.length ? ` (${kinds.join(', ')})` : ''}`
          : fromEnv ? 'credentials from environment variables' : 'no profiles in ~/.aws',
        identities,
        current,
      };
    }
    case 'gh': {
      const status = await run(file, ['auth', 'status']);
      const { accounts, active } = parseGhStatus(status.out);
      return {
        auth: accounts.length ? 'ok' : 'none',
        authSummary: accounts.length ? `${accounts.length === 1 ? 'logged in as' : `${accounts.length} accounts, active`} ${active ?? accounts[0]!.user}` : 'not logged in (gh auth login)',
        // The same user can be listed twice (a GH_TOKEN and a keyring login for one host): one row per account.
        identities: accounts.filter((item, index) => accounts.findIndex((other) => other.user === item.user) === index)
          .map((item) => ({ id: item.user, label: item.user, detail: item.host })),
        current: active,
      };
    }
    default: {
      const name = (await run(file, ['config', '--get', 'user.name'])).out.trim();
      return { auth: 'n/a', authSummary: name ? `commits as ${name}` : 'no user.name set', identities: [], current: null };
    }
  }
}

// ---------- installing ----------

const WINGET_ID: Record<string, string> = { kubectl: 'Kubernetes.kubectl', aws: 'Amazon.AWSCLI', gh: 'GitHub.cli', git: 'Git.Git' };
const BREW_FORMULA: Record<string, string> = { kubectl: 'kubernetes-cli', aws: 'awscli', gh: 'gh', git: 'git' };
const LINUX_MANUAL: Record<string, string> = {
  kubectl: 'sudo snap install kubectl --classic',
  aws: 'sudo snap install aws-cli --classic',
  gh: 'sudo apt install gh   (see https://cli.github.com/ if apt does not have it)',
  git: 'sudo apt install git',
};

export interface InstallPlan extends CliToolInstallInfo {
  command?: string;
  args?: string[];
}

/** How howlness would install a tool here, and the command to give a person when it cannot. */
export function installPlan(id: string, platform: string = process.platform, hasManager: (binary: string) => boolean = (binary) => !!findBinary(binary)): InstallPlan {
  if (platform === 'win32') {
    const manual = `winget install --id ${WINGET_ID[id] ?? id} -e`;
    return hasManager('winget')
      ? { available: true, manager: 'winget', manual, command: 'winget', args: ['install', '--id', WINGET_ID[id] ?? id, '-e', '--accept-source-agreements', '--accept-package-agreements', '--silent'] }
      : { available: false, manual };
  }
  const brew = `brew install ${BREW_FORMULA[id] ?? id}`;
  if (hasManager('brew')) return { available: true, manager: 'Homebrew', manual: brew, command: 'brew', args: ['install', BREW_FORMULA[id] ?? id] };
  return { available: false, manual: platform === 'darwin' ? brew : LINUX_MANUAL[id] ?? brew };
}

const MAX_LOG = 80;

/** One install at a time per tool; progress is polled by the page. */
export class CliInstaller {
  #jobs = new Map<string, CliToolInstallState>();

  state(id: string): CliToolInstallState {
    return this.#jobs.get(id) ?? { tool: id, state: 'idle', log: [] };
  }

  /** Starts the install; resolves when it has started (not finished). Throws when it cannot start. */
  start(id: string): CliToolInstallState {
    const def = CLI_TOOLS.find((tool) => tool.id === id);
    if (!def) throw new Error(`There is no CLI tool called ${id}.`);
    if (this.#jobs.get(id)?.state === 'running') return this.state(id);
    const plan = installPlan(id);
    const job: CliToolInstallState = { tool: id, state: 'running', log: [] };
    this.#jobs.set(id, job);
    const push = (text: string) => {
      for (const line of text.split(/[\r\n]+/)) {
        const clean = line.replace(/[\u2500-\u259f]/g, '').replace(/^[\s\\|/-]+$/, '').trim();
        if (clean) job.log.push(clean.slice(0, 300));
      }
      if (job.log.length > MAX_LOG) job.log.splice(0, job.log.length - MAX_LOG);
    };
    const fail = (why: string) => {
      job.state = 'error';
      job.error = `${why} Install it yourself with: ${plan.manual}`;
    };
    if (!plan.available || !plan.command) {
      fail(`howlness has no package manager to install ${def.name} with on this machine.`);
      return this.state(id);
    }
    push(`${plan.command} ${(plan.args ?? []).join(' ')}`);
    const child = spawn(plan.command, plan.args ?? [], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: toolEnv() });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => push(chunk));
    child.stderr.on('data', (chunk: string) => push(chunk));
    child.on('error', (error) => fail(`The installer could not start (${error.message}).`));
    child.on('close', (code) => {
      if (job.state !== 'running') return;
      const found = findBinary(def.binary);
      if (found) {
        // The running process does not see a PATH change made by the installer: make this program findable for sessions.
        const dir = path.dirname(found);
        const entries = (process.env.PATH ?? '').split(path.delimiter);
        if (!entries.includes(dir)) process.env.PATH = [dir, ...entries].join(path.delimiter);
        job.state = 'done';
        push(`${def.name} is installed at ${found}`);
      } else if (code === 0) {
        job.state = 'done';
        push(`${def.name} was installed, but it is not on PATH yet. Restart howlness if sessions do not find it.`);
      } else {
        fail(`The install failed (exit code ${code}).`);
      }
    });
    return this.state(id);
  }
}

// ---------- the whole picture ----------

export async function detectTool(
  def: CliToolDef,
  settings: Record<string, CliToolSetting> | undefined,
  home: string = os.homedir(),
): Promise<CliToolStatus> {
  const mode = cliToolMode(settings, def.id);
  const install = installPlan(def.id);
  const base = {
    id: def.id,
    name: def.name,
    description: def.description,
    mode,
    defaultMode: def.defaultMode,
    identityNoun: def.identityNoun,
    docs: def.docs,
    install: { available: install.available, manual: install.manual, ...(install.manager ? { manager: install.manager } : {}) },
  };
  const file = findBinary(def.binary);
  if (!file) {
    return { ...base, installed: false, auth: 'unknown', authSummary: 'not installed', identities: [], selected: null, allowed: [] };
  }
  const [version, found] = await Promise.all([versionOf(def, file), authOf(def, file, home)]);
  const picked = settings?.[def.id]?.selected ?? null;
  const selected = picked && found.identities.some((item) => item.id === picked) ? picked : found.current;
  return {
    ...base,
    installed: true,
    path: file,
    ...(version ? { version } : {}),
    auth: found.auth,
    authSummary: found.authSummary,
    identities: found.identities,
    selected,
    allowed: resolveAllowedIdentities(settings?.[def.id]?.allowed, found.identities.map((item) => item.id), usesDefaultIdentity(def.identityNoun) ? selected : undefined),
  };
}

let detected: CliToolStatus[] = [];

/**
 * The statuses of the last detection: what a session's capability line uses, because it is built synchronously and
 * must not spawn `gh` (or wait for a cluster) while a turn starts. Empty until the first detection has finished; the
 * engine starts one at boot, and the CLI tools page refreshes it.
 */
export function lastDetectedTools(): CliToolStatus[] {
  return detected;
}

export async function detectTools(settings: Record<string, CliToolSetting> | undefined): Promise<CliToolStatus[]> {
  const tools = await Promise.all(CLI_TOOLS.map((def) => detectTool(def, settings)));
  detected = tools;
  return tools;
}
