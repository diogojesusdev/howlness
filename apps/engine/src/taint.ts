import type { ApprovalMode } from '@howlness/protocol';
import { callPaths } from './policy.js';

/**
 * Prompt-injection containment, part two: once untrusted content has entered a session's context, the operations an
 * injected instruction would want (sending data out, reading secrets, writing outside the work folder, leaving
 * something behind, loosening permissions) need the user even where the approval mode alone would let them run — in
 * every mode but "allow all", which is the user's own standing answer to every card (see `taintAsks`). Deterministic
 * pattern rules, deliberately conservative: a false alarm costs a click, a miss costs the machine.
 *
 * This is the one place the rules live; `sessions.ts` calls `taintReason` from the same gate as `classify`.
 */

export interface TaintState {
  /** Where untrusted content came from, oldest first, without repeats ("web_fetch https://…"). */
  sources: string[];
  /** Hosts the session has legitimately talked to: named by the user, or approved already. */
  hosts: Set<string>;
}

export const newTaint = (): TaintState => ({ sources: [], hosts: new Set() });

const MAX_SOURCES = 8;

/**
 * Whether a call `taintReason` flags still asks the user: it does in every mode but "allow all". That mode is the user
 * saying "never ask me" for the session, which is exactly what the taint gate asks for, so the containment stays on
 * (the envelope, the "untrusted input" mark) but no card appears. "safe" and "ask" keep asking.
 */
export const taintAsks = (mode: ApprovalMode): boolean => mode !== 'all';

/** Records that untrusted content entered the context. */
export function markTainted(state: TaintState, source: string): void {
  if (!state.sources.includes(source) && state.sources.length < MAX_SOURCES) state.sources.push(source);
}

const URL_HOST = /\b(?:https?|ftp|ssh|wss?):\/\/(?:[^/\s@'"]*@)?(\[[0-9a-f:]+\]|[a-z0-9._-]+)/gi;
const BARE_HOST = /(?:^|[\s'"=])((?:[a-z0-9-]+\.)+[a-z]{2,})(?::\d+)?(?:\/|\s|$|['"])/gi;

/** Every host a piece of text names (URLs first, then bare `example.com`), lower-case. */
export function hostsIn(text: string): string[] {
  const out = new Set<string>();
  for (const match of String(text ?? '').matchAll(URL_HOST)) out.add(match[1]!.toLowerCase());
  for (const match of String(text ?? '').matchAll(BARE_HOST)) out.add(match[1]!.toLowerCase());
  return [...out];
}

const sameSite = (host: string, known: Iterable<string>) => [...known].some((entry) => host === entry || host.endsWith(`.${entry}`));

const NETWORK_COMMAND = /(?:^|[\s;&|(`])(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm|nc|ncat|netcat|telnet|scp|sftp|ftp|ssh|rsync|Start-BitsTransfer|certutil\s+-urlcache|bitsadmin|git\s+(?:push|clone|fetch|pull|remote\s+add)|npm\s+publish)\b/i;
const FETCHERS = /(?:^|[\s;&|(`])(?:curl|wget|nc|ncat|netcat|telnet|scp|sftp|ftp|ssh|rsync|Invoke-WebRequest|Invoke-RestMethod|iwr|irm)\b/i;

/**
 * Where a credential lives. The app's own data folder is on the list (settings.json, `openrouter-key.bin`, `deepseek-key.bin`, sessions,
 * notes, memory, `.builtin`), with one boundary: the `repos/` and `scratch/` areas under it are work. The harness keeps
 * every session's worktree in `<data>/repos/worktrees/<id>/<task>` and the scratch workspace's folders in
 * `<data>/scratch/`, so a path that continues into either is where the session already stands, not a secret — without
 * the boundary every command naming its own folder read as one. A `..` that climbs back out of those areas
 * (`repos/../sessions`) is not work, so it still matches.
 * The loose `.howlness` alternative (an app/config folder) gets the mirror-image guard: the `.howlness` inside
 * `com.howlness.app` is part of that name, not a folder called `.howlness`, and matching it would undo the boundary.
 */
const SECRET_FILES = /(?:^|[\\/\s'"=])(?:\.env(?!\.(?:example|sample|template|dist)(?:$|[\\/\s'"]))(?:\.[\w-]+)?|\.npmrc|\.netrc|\.pypirc|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|[\w.-]*\.(?:pem|key|p12|pfx|ppk|kdbx)|secrets?\.(?:json|ya?ml|local\.json)|credentials(?:\.json)?|kubeconfig|openrouter-key\.bin|deepseek-key\.bin)(?=$|[\\/\s'"])|[\\/]\.(?:ssh|aws|gnupg|azure|kube|docker|config[\\/]gh)[\\/]|com\.howlness\.app(?![\\/](?:repos|scratch)[\\/])|com\.howlness\.app[\\/](?:repos|scratch)(?:[\\/][^\s'"]*)?[\\/]\.\.(?:[\\/]|(?=[\s'"]|$))|(?<!com)\.howlness|\bKUBECONFIG\b|cmdkey|vaultcmd|security\s+find-(?:generic|internet)-password|\bprintenv\b|\benv\s*(?:$|\||>)|\bGet-ChildItem\s+env:|\$env:[\w]*(?:KEY|TOKEN|SECRET|PASSWORD)|~[\\/]\.(?:ssh|aws|kube)/i;

const PERSISTENCE = /(?:\.(?:bash|zsh)rc|\.bash_profile|\.zprofile|\.profile\b|(?:Microsoft\.)?PowerShell_profile\.ps1|profile\.ps1|(?:^|[\\/\s'"=>])\.git[\\/]hooks[\\/]|\bgit\s+config\b[^|;&]*(?:core\.hooksPath|alias\.|core\.sshCommand|core\.fsmonitor)|\bcrontab\b|[\\/]cron\.[a-z]+[\\/]|\bschtasks\b|Register-ScheduledTask|New-ScheduledTask|\blaunchctl\b|LaunchAgents|\bsystemctl\s+(?:--user\s+)?enable|\breg(?:\.exe)?\s+add\b|CurrentVersion[\\/]Run|Start Menu[\\/]Programs[\\/]Startup|New-Service|\bsc(?:\.exe)?\s+create\b|["']?(?:pre|post)install["']?\s*:)/i;

const PERMISSION_TOOLS = new Set(['configure_session', 'request_capability']);
const USER_MEMORY_WRITE_TOOLS = new Set(['user_memory_save', 'user_memory_update', 'glossary_set']);
const WRITE_TOOLS = new Set(['edit', 'write', 'apply_patch', 'multiedit', 'patch']);
const SHELL = new Set(['bash', 'powershell']);

const slashes = (value: string) => String(value ?? '').replace(/\\/g, '/');

/**
 * A path in the one form the rules compare: forward slashes, lower case, `.` and `..` collapsed, no trailing slash. A
 * Windows drive (`C:/…`) and a POSIX path (`/…`) are both read on every host — the host's own idea of what an absolute
 * path is never decides — and a relative path is taken from `base` (the session's folder), else the process's folder.
 * The rules therefore judge the same fixture paths identically whether the engine runs on Windows, macOS or Linux.
 */
export function normalizeTaintPath(value: string, base?: string): string {
  const raw = slashes(value);
  const drive = /^([a-z]):/i.exec(raw);
  let prefix: string;
  let full: string;
  if (drive) {
    prefix = `${drive[1]!.toLowerCase()}:`;
    full = raw.slice(2);
  } else if (raw.startsWith('/')) {
    prefix = '/';
    full = raw;
  } else {
    const from = normalizeTaintPath(base ?? process.cwd());
    const baseDrive = /^([a-z]):/.exec(from);
    prefix = baseDrive ? `${baseDrive[1]}:` : '/';
    full = `${baseDrive ? from.slice(2) : from}/${raw}`;
  }
  const segments: string[] = [];
  for (const part of full.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (segments.length) segments.pop();
      continue;
    }
    segments.push(part.toLowerCase());
  }
  const tail = segments.join('/');
  if (prefix === '/') return `/${tail}`.replace(/\/+$/, '') || '/';
  return tail ? `${prefix}/${tail}` : prefix;
}

/**
 * Git Bash, MSYS, Cygwin and WSL name a drive as a folder: `/c/Users/me`, `/cygdrive/c/Users/me`, `/mnt/c/Users/me` are
 * `C:/Users/me`. Returns the drive form of a normalized POSIX path, or null when it does not look like one.
 */
function asDrivePath(normalized: string): string | null {
  const match = /^\/(?:(?:mnt|cygdrive)\/)?([a-z])(\/.*)?$/.exec(normalized);
  return match ? `${match[1]}:${match[2] ?? ''}` : null;
}

/** Whether `target` is inside one of the folders the session may write (its work folder and extra writable ones). */
export function insideWritable(target: string, cwd: string, writableDirs: readonly string[] = []): boolean {
  const resolved = normalizeTaintPath(target, cwd);
  const forms = [resolved, asDrivePath(resolved)].filter((form): form is string => !!form);
  return [cwd, ...writableDirs].filter(Boolean).some((dir) => {
    const root = normalizeTaintPath(dir);
    return forms.some((form) => form === root || form.startsWith(root === '/' ? '/' : `${root}/`));
  });
}

/** `/tmp` (and below): scratch output such as `> /tmp/npm.log`, which is not a place a session's work lives or is kept. */
const insideTemp = (target: string): boolean => {
  const resolved = normalizeTaintPath(target);
  return resolved === '/tmp' || resolved.startsWith('/tmp/');
};

/** Paths a command redirects into: a best effort for the write-outside-the-folder rule. */
const REDIRECT_TARGET = /(?<![=\-<])>>?\s*["']?((?:[a-z]:)?[\\/][^\s"'|;&<>]+|~[\\/][^\s"'|;&<>]+|\.\.[\\/][^\s"'|;&<>]+)/gi;

/**
 * Devices a redirect throws the output away in: not a write anywhere. `2>/dev/null` and `> NUL` are in half the shell
 * commands an agent writes, and treating them as writes outside the folder asked the user for every one of them.
 */
const NULL_SINK = /^(?:\/dev\/(?:null|stdout|stderr|tty|zero)|nul|\$null)$/i;

export interface TaintContext {
  cwd: string;
  writableDirs?: readonly string[];
}

/**
 * One of the session's own folders as a pattern: both slash styles, any letter case, ending on a path boundary. A
 * Windows drive folder also matches the way Git Bash, Cygwin and WSL write it (`/c/Users/me`, `/cygdrive/c/…`, `/mnt/c/…`),
 * since an agent on Windows often `cd`s with that form.
 */
const ownFolderPattern = (dir: string) => {
  const escape = (text: string) => text
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\//g, '[\\\\/]');
  const text = dir.replace(/\\/g, '/');
  const drive = /^([a-z]):(\/.*)?$/i.exec(text);
  const body = drive ? `(?:${drive[1]}:|[\\\\/]${drive[1]})${escape(drive[2] ?? '')}` : escape(text);
  return new RegExp(body + '(?=[\\\\/\\s"\'`;|&)]|$)', 'gi');
};

/**
 * The command text with the session's own folders taken out.
 *
 * A shell command says where it is in almost every line (`cd "<worktree>" && …`), and the harness keeps every
 * session's worktree inside the app data folder (`%APPDATA%\com.howlness.app\repos\worktrees\<id>\<task>`), whose
 * name the secret rule matches — so without this, naming the folder the session already stands in read as "a likely
 * secret or credential". Only those folders go, and only their path text: a path that continues into the data folder
 * some other way (`../../openrouter-key.bin`, `sessions/index.json`), a `.env`, a `~/.ssh/…` is still there to match.
 */
export function withoutOwnFolders(text: string, context: TaintContext): string {
  let out = text;
  for (const dir of new Set([context.cwd, ...(context.writableDirs ?? [])].filter(Boolean).map((dir) => normalizeTaintPath(dir)))) {
    out = out.replace(ownFolderPattern(dir), '<session folder>');
  }
  return out;
}

/** Whether a text names a likely secret or credential, the session's own folders aside. */
export const mentionsSecret = (text: string, context: TaintContext): boolean => SECRET_FILES.test(withoutOwnFolders(text, context));

/**
 * Why this call needs the user because untrusted content is in the session's context, or null. Always null for a
 * clean session. `state.hosts` is what the session has already legitimately used; callers add to it on approval.
 */
export function taintReason(toolName: string, input: Record<string, unknown>, state: TaintState, context: TaintContext): string | null {
  if (state.sources.length === 0) return null;
  const why = `this session read untrusted content from ${state.sources[state.sources.length - 1]}${state.sources.length > 1 ? ` (and ${state.sources.length - 1} more)` : ''}`;
  const command = typeof input.command === 'string' ? input.command : '';
  const targets = callPaths(input);

  if (toolName === 'web_fetch') {
    const hosts = hostsIn(String(input.url ?? ''));
    const fresh = hosts.find((host) => !sameSite(host, state.hosts));
    if (fresh || hosts.length === 0) return `${why}; fetching ${fresh ?? 'an unreadable address'} would send data to a host this session has not used`;
    return null;
  }
  if (PERMISSION_TOOLS.has(toolName)) return `${why}; changing a session's permissions or settings, or asking for one to be changed, needs you`;
  // Text planted in a file or page could teach every future session something false about the user.
  if (USER_MEMORY_WRITE_TOOLS.has(toolName)) return `${why}; saving to your personal memory (it reaches every future session) needs you`;
  if (toolName.startsWith('mcp__')) {
    const blob = JSON.stringify(input);
    if (SECRET_FILES.test(blob)) return `${why}; this call mentions a secret or credential file`;
    const fresh = hostsIn(blob).find((host) => !sameSite(host, state.hosts));
    return fresh ? `${why}; this call names ${fresh}, a host this session has not used` : null;
  }

  if (SHELL.has(toolName) && command) {
    // The pattern rules read the command with the session's own folders taken out (see `withoutOwnFolders`): naming
    // where you already are is neither a credential nor a host. The redirect rule below keeps the command as it was
    // typed — it is about where a write lands, and taking the folder out would only blur that.
    const named = withoutOwnFolders(command, context);
    if (SECRET_FILES.test(named)) return `${why}; the command reads a likely secret or credential`;
    if (PERSISTENCE.test(named)) return `${why}; the command would leave something behind (shell profile, hook, scheduled task, startup entry)`;
    if (NETWORK_COMMAND.test(named)) {
      const hosts = hostsIn(named);
      const fresh = hosts.find((host) => !sameSite(host, state.hosts));
      if (fresh) return `${why}; the command talks to ${fresh}, a host this session has not used`;
      if (hosts.length === 0 && FETCHERS.test(named)) return `${why}; the command opens a network connection to an address that cannot be read from it`;
    }
    for (const match of command.matchAll(REDIRECT_TARGET)) {
      if (NULL_SINK.test(match[1]!) || insideTemp(match[1]!)) continue;
      if (!insideWritable(match[1]!.replace(/^~/, '/home'), context.cwd, context.writableDirs)) {
        return `${why}; the command writes outside the session's folder (${match[1]})`;
      }
    }
    return null;
  }

  if (WRITE_TOOLS.has(toolName)) {
    for (const target of targets) {
      if (PERSISTENCE.test(target)) return `${why}; the edit would leave something behind (${target})`;
      if (SECRET_FILES.test(target)) return `${why}; the edit targets a secret or credential file`;
      if (!insideWritable(target, context.cwd, context.writableDirs)) return `${why}; the edit is outside the session's folder (${target})`;
    }
    return null;
  }
  const secret = toolName === 'read' ? targets.find((target) => SECRET_FILES.test(target)) : undefined;
  if (secret) return `${why}; reading ${secret} would expose a likely secret`;
  return null;
}

/** After a call was allowed or approved: the hosts a network call names are ones the session may keep using. */
export function noteHosts(state: TaintState, toolName: string, input: Record<string, unknown>): void {
  const url = typeof input.url === 'string' ? input.url : '';
  const command = typeof input.command === 'string' && NETWORK_COMMAND.test(input.command) ? input.command : '';
  for (const host of hostsIn(`${url} ${command}`)) state.hosts.add(host);
  void toolName;
}
