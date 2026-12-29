/**
 * CLI tools: `kubectl`, `aws`, `gh` and `git` as the lean way to reach a cluster, a cloud and GitHub. No MCP server, so
 * no tool list in every prompt; the agent runs the command in its shell and this file decides, per tool, whether
 * the user's setting lets that command run.
 *
 * The classifier reads the shell command the way a careful person would and answers, for every invocation of a
 * known tool: does it only read, does it change something, or does it read secret values. Anything it cannot
 * place counts as a change ("unknown is not read-only"). Like the other gates in the engine it is a guardrail, not a
 * sandbox: it covers pipes, chains, subshells, `bash -c`, wrappers like `sudo`/`xargs`/`watch`, here-documents and
 * the verbs a session would realistically run; it cannot see a command built from a variable or fetched from a file.
 */
import { CLI_TOOL_MODES, isCliToolMode, type CliToolMode, type CliToolSetting } from '@howlness/protocol';
import { scopeCliMode } from './capability-scope.js';

export type CliAccess = 'read' | 'write' | 'secret';

export interface CliInvocation {
  tool: string;
  access: CliAccess;
  /** The command as the classifier saw it, shortened: "kubectl delete pod web". */
  command: string;
  /** Why it is not a plain read, in words the agent can act on. Empty for a read. */
  reason: string;
}

export interface CliToolDef {
  id: string;
  name: string;
  /** The program's name on PATH, without extension. */
  binary: string;
  description: string;
  defaultMode: CliToolMode;
  /** "context", "profile", "account": what the user can pick as the default. */
  identityNoun: string;
  /** The tool's own documentation. */
  docs: string;
}

/** The registry. Adding a tool is an entry here, a classifier below, and a detector in `cli-tools-detect.ts`. */
export const CLI_TOOLS: readonly CliToolDef[] = [
  { id: 'kubectl', name: 'kubectl', binary: 'kubectl', description: 'Kubernetes: inspect clusters, workloads and logs.', defaultMode: 'read-only', identityNoun: 'context', docs: 'https://kubernetes.io/docs/reference/kubectl/' },
  { id: 'aws', name: 'AWS CLI', binary: 'aws', description: 'Amazon Web Services: describe and list resources, read logs.', defaultMode: 'read-only', identityNoun: 'profile', docs: 'https://docs.aws.amazon.com/cli/' },
  { id: 'gh', name: 'GitHub CLI', binary: 'gh', description: 'GitHub: pull requests, issues, runs and the API.', defaultMode: 'read-only', identityNoun: 'account', docs: 'https://cli.github.com/manual/' },
  // Git keeps what it always had: sessions commit and branch, behind the normal approvals.
  { id: 'git', name: 'Git', binary: 'git', description: 'Version control in the session folder.', defaultMode: 'read-write', identityNoun: '', docs: 'https://git-scm.com/docs' },
];

export function cliToolDef(id: string): CliToolDef | undefined {
  return CLI_TOOLS.find((tool) => tool.id === id);
}

/**
 * The mode of a tool: the workspace's override (when one is named), else what the user set in Configure, else the
 * tool's default.
 */
export function cliToolMode(settings: Record<string, CliToolSetting> | undefined, id: string, scopeId?: string | null): CliToolMode {
  const pinned = scopeCliMode(scopeId, id);
  if (pinned) return pinned;
  const chosen = settings?.[id]?.mode;
  if (chosen && (CLI_TOOL_MODES as readonly string[]).includes(chosen)) return chosen;
  return cliToolDef(id)?.defaultMode ?? 'read-write';
}

/** How many identities one tool may allow: more than any machine has, so a forged list cannot grow the prompt. */
export const MAX_ALLOWED_IDENTITIES = 24;

/** A list of identity names from a request body: trimmed, de-duplicated, capped. Null when it is not such a list. */
export function cleanIdentityList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const names: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    if (!item.trim()) continue;
    const name = item.trim().slice(0, 100);
    if (!names.includes(name)) names.push(name);
    if (names.length >= MAX_ALLOWED_IDENTITIES) break;
  }
  return names;
}

/**
 * The identities sessions may use: the stored list filtered to the ones the tool still has. With nothing stored, a
 * GitHub machine starts with all of its accounts ticked, while a tool given a `fallback` (the default kubeconfig
 * context or AWS profile) starts with only that one, as before the list existed: a session never reaches another
 * cluster or account until the user ticks it. An empty stored list stays empty: the user unticked everything.
 */
export function resolveAllowedIdentities(stored: unknown, identities: readonly string[], fallback?: string | null): string[] {
  const unset = (): string[] => (fallback === undefined ? [...identities] : fallback && identities.includes(fallback) ? [fallback] : []);
  if (stored === undefined || stored === null) return unset();
  // A stored list that is not a list at all reads as "never set", so a corrupt setting never locks sessions out.
  const wanted = cleanIdentityList(stored);
  if (wanted === null) return unset();
  return wanted.filter((name) => identities.includes(name));
}

/** Tools whose identity has a default sessions start on (kubectl contexts, AWS profiles), unlike GitHub accounts. */
export const usesDefaultIdentity = (noun: string): boolean => noun === 'context' || noun === 'profile';

/**
 * What a `POST /api/cli-tools/:id` body may set, cleaned: the mode, the active identity (`selected`), and the
 * identities sessions may use (`allowed`). An `allowed` that is not a list of strings is refused rather than
 * half-applied.
 */
export function cliToolPatch(input: unknown): { patch: CliToolSetting } | { error: string } {
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const patch: CliToolSetting = {};
  if (body.mode !== undefined) {
    if (!isCliToolMode(body.mode)) return { error: 'mode must be disabled, read-only or read-write.' };
    patch.mode = body.mode;
  }
  if (body.selected !== undefined) patch.selected = typeof body.selected === 'string' && body.selected.trim() ? body.selected.trim() : null;
  if (body.allowed !== undefined) {
    const allowed = cleanIdentityList(body.allowed);
    if (allowed === null) return { error: 'allowed must be a list of names.' };
    patch.allowed = allowed;
  }
  return { patch };
}

// ---------- reading a shell command ----------

const MAX_DEPTH = 4;

/** `$(…)`, backticks and `<(…)` bodies are commands of their own; quotes decide what is data. */
function parseShell(text: string, depth = 0): string[][] {
  const commands: string[][] = [];
  let words: string[] = [];
  let word = '';
  let inWord = false;
  let single = false;
  let double = false;

  const endWord = () => {
    if (inWord) words.push(word);
    word = '';
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
  };
  const nested = (inner: string) => {
    if (depth < MAX_DEPTH) for (const command of parseShell(inner, depth + 1)) commands.push(command);
  };

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    const next = text[i + 1];
    if (single) {
      if (char === "'") single = false;
      else word += char;
      continue;
    }
    // A command substitution runs whether or not it is inside double quotes.
    if (char === '$' && next === '(') {
      const end = matchingParen(text, i + 1);
      nested(text.slice(i + 2, end));
      word += '$()';
      inWord = true;
      i = end;
      continue;
    }
    if (char === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i) {
        nested(text.slice(i + 1, end));
        word += '$()';
        inWord = true;
        i = end;
        continue;
      }
    }
    if (char === '\\' && (next === '"' || next === "'" || next === '`' || next === '$')) {
      word += next;
      inWord = true;
      i += 1;
      continue;
    }
    if (char === '\\' && next === '\n') {
      i += 1;
      endWord();
      continue;
    }
    if (double) {
      if (char === '"') double = false;
      else word += char;
      continue;
    }
    if (char === "'") {
      single = true;
      inWord = true;
      continue;
    }
    if (char === '"') {
      double = true;
      inWord = true;
      continue;
    }
    if (char === '<' && next === '(' ) {
      const end = matchingParen(text, i + 1);
      nested(text.slice(i + 2, end));
      i = end;
      continue;
    }
    if (char === ';' || char === '\n' || char === '\r' || char === '|' || char === '&' || char === '(' || char === ')') {
      endCommand();
      continue;
    }
    if (char === ' ' || char === '\t') {
      endWord();
      continue;
    }
    word += char;
    inWord = true;
  }
  endCommand();
  return commands;
}

function matchingParen(text: string, open: number): number {
  let depth = 0;
  let quote = '';
  for (let i = open; i < text.length; i += 1) {
    const char = text[i]!;
    if (quote) {
      if (char === quote) quote = '';
      continue;
    }
    if (char === "'" || char === '"') quote = char;
    else if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

/** The bodies of here-documents are data: only the line that starts one is a command. */
function withoutHeredocs(text: string): string {
  return text.replace(/<<-?[ \t]*(['"]?)([A-Za-z_][\w-]*)\1[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g, (match) => match.slice(0, match.indexOf('\n')));
}

const WRAPPERS = new Set([
  'sudo', 'doas', 'env', 'time', 'command', 'nohup', 'exec', 'xargs', 'watch', 'timeout', 'nice', 'ionice', 'stdbuf', 'builtin',
  'call', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', 'start-process', 'invoke-command', 'chroot', 'setsid', 'unbuffer',
]);
/** Flags of the wrappers above that take a value, so the value is not mistaken for the program. */
const WRAPPER_VALUE_FLAGS = new Set(['-u', '-g', '-n', '-i', '-I', '-L', '-P', '-s', '-t', '-d', '-c', '-C', '-k', '-S', '-p']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'cmd', 'eval', 'invoke-expression', 'iex', 'su', 'busybox']);

const baseName = (word: string): string => {
  const last = word.replace(/\\/g, '/').split('/').pop() ?? word;
  return last.toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, '');
};

function isWrapperNoise(word: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(word) || /^-/.test(word) || /^\d+[smhd]?$/.test(word) || word === '{' || word === '}' || word === '{}' || word === '!';
}

/** Every call of a known tool in `command`, with what each one does. */
export function cliInvocations(command: string, depth = 0): CliInvocation[] {
  const found: CliInvocation[] = [];
  if (depth > MAX_DEPTH) return found;
  for (const words of parseShell(withoutHeredocs(command))) {
    let i = 0;
    let wrapped = false;
    let skipValue = false;
    for (; i < words.length; i += 1) {
      const word = words[i]!;
      if (skipValue) {
        skipValue = false;
        continue;
      }
      if (WRAPPERS.has(word.toLowerCase())) {
        wrapped = true;
        continue;
      }
      if (isWrapperNoise(word)) {
        if (wrapped && WRAPPER_VALUE_FLAGS.has(word)) skipValue = true;
        continue;
      }
      break;
    }
    const program = words[i];
    if (!program) continue;
    const name = baseName(program);
    const def = CLI_TOOLS.find((tool) => tool.binary === name);
    if (def) {
      const args = words.slice(i + 1);
      const verdict = CLASSIFIERS[def.id]?.(args) ?? { access: 'write' as const, reason: 'this tool has no classifier' };
      found.push({ tool: def.id, access: verdict.access, reason: verdict.access === 'read' ? '' : verdict.reason, command: [name, ...args].join(' ').slice(0, 160) });
      // The arguments can hold a command of their own (`xargs`-style); `$()` bodies were already parsed.
      continue;
    }
    if (SHELLS.has(name)) {
      const rest = words.slice(i + 1);
      for (const word of rest) if (/\s|[;&|]/.test(word)) found.push(...cliInvocations(word, depth + 1));
      if (name === 'cmd' || name === 'powershell' || name === 'pwsh') {
        // `cmd /c kubectl …` and `powershell -NoProfile -Command kubectl …` take the command as the words after the flags.
        let start = 0;
        while (start < rest.length && /^[-/]/.test(rest[start]!)) start += 1;
        found.push(...cliInvocations(rest.slice(start).join(' '), depth + 1));
      }
    }
  }
  return found;
}

// ---------- per-tool classifiers ----------

interface Verdict {
  access: CliAccess;
  reason: string;
}
const read: Verdict = { access: 'read', reason: '' };
const write = (reason: string): Verdict => ({ access: 'write', reason });
const secret = (reason: string): Verdict => ({ access: 'secret', reason });

interface Parsed {
  /** Words that are not flags or flag values, in order. */
  positional: string[];
  /** Flag names, as written (`--output`, `-n`), with the value after `=` kept in `values`. */
  flags: Set<string>;
  values: Map<string, string>;
}

function parseArgs(args: string[], valueFlags: ReadonlySet<string>): Parsed {
  const positional: string[] = [];
  const flags = new Set<string>();
  const values = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === '--') {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      const eq = arg.indexOf('=');
      const name = eq > 0 ? arg.slice(0, eq) : arg;
      flags.add(name);
      if (eq > 0) values.set(name, arg.slice(eq + 1));
      else if (valueFlags.has(name) && i + 1 < args.length) {
        values.set(name, args[i + 1]!);
        i += 1;
      }
      continue;
    }
    positional.push(arg);
  }
  return { positional, flags, values };
}

const has = (parsed: Parsed, ...names: string[]) => names.some((name) => parsed.flags.has(name));
const valueOf = (parsed: Parsed, ...names: string[]) => names.map((name) => parsed.values.get(name)).find((value) => value !== undefined);

// kubectl

const KUBE_VALUE_FLAGS = new Set([
  '-n', '--namespace', '--context', '--cluster', '--user', '--kubeconfig', '-s', '--server', '--token', '--as', '--as-group', '--as-uid',
  '--request-timeout', '--certificate-authority', '--client-certificate', '--client-key', '--cache-dir', '--tls-server-name', '--username',
  '--password', '--profile', '--profile-output', '--log-flush-frequency', '-v', '--v', '-o', '--output', '-l', '--selector', '-c', '--container',
  '--field-selector', '-f', '--filename', '-k', '--kustomize', '--sort-by', '--chunk-size', '--template', '--since', '--since-time', '--tail',
  '--limit-bytes', '--for', '--timeout', '-L', '--label-columns', '--raw',
]);
const KUBE_READ = new Set(['get', 'describe', 'logs', 'top', 'explain', 'api-resources', 'api-versions', 'cluster-info', 'version', 'events', 'diff', 'wait', 'completion', 'options', 'help', 'kustomize']);

function kubectl(args: string[]): Verdict {
  const parsed = parseArgs(args, KUBE_VALUE_FLAGS);
  const [verb, sub, ...more] = parsed.positional;
  if (!verb) return has(parsed, '--version', '-h', '--help') ? read : write('kubectl was run without a command it knows');
  const output = valueOf(parsed, '-o', '--output');
  switch (verb) {
    case 'get': {
      const kinds = [sub ?? '', ...more].join(',').toLowerCase();
      const showsValues = output !== undefined && !/^(name|wide)$/.test(output);
      if (/\bsecrets?\b|^secrets?\//.test(kinds.replace(/,/g, ' ')) && showsValues) return secret('printing Secrets exposes their values');
      if (/secret/i.test(valueOf(parsed, '--raw') ?? '')) return secret('reading the Secrets API path exposes their values');
      return read;
    }
    case 'config':
      if (sub === 'view') return has(parsed, '--raw') ? secret('config view --raw prints credentials') : read;
      return ['get-contexts', 'current-context', 'get-clusters', 'get-users'].includes(sub ?? '') ? read : write(`kubectl config ${sub ?? ''} changes the kubeconfig`);
    case 'auth':
      return sub === 'can-i' || sub === 'whoami' ? read : write(`kubectl auth ${sub ?? ''} may change access`);
    case 'rollout':
      return sub === 'status' || sub === 'history' ? read : write(`kubectl rollout ${sub ?? ''} changes a workload`);
    case 'plugin':
      return sub === 'list' ? read : write('kubectl plugin may run other programs');
    default:
      return KUBE_READ.has(verb) ? read : write(`kubectl ${verb} changes or reaches into the cluster`);
  }
}

// aws

const AWS_VALUE_FLAGS = new Set([
  '--profile', '--region', '--endpoint-url', '--output', '--query', '--cli-input-json', '--cli-input-yaml', '--ca-bundle', '--cli-read-timeout',
  '--cli-connect-timeout', '--color', '--cli-binary-format',
]);
const AWS_READ_PREFIX = /^(describe|list|get|lookup|batch-get|filter|search|head|estimate|validate|simulate|view)-/;
const AWS_READ_EXACT = new Set(['query', 'scan', 'tail', 'ls', 'wait', 'help', 'select-object-content']);
const AWS_SECRET_OPS = new Set([
  'get-secret-value', 'get-login-password', 'get-authorization-token', 'get-session-token', 'get-credentials-for-identity', 'get-role-credentials',
  'get-federation-token', 'get-id-token', 'get-open-id-token', 'decrypt', 'get-password-data',
]);

function aws(args: string[]): Verdict {
  const parsed = parseArgs(args, AWS_VALUE_FLAGS);
  const [service, operation, sub] = parsed.positional;
  if (!service) return has(parsed, '--version', '--help', 'help') ? read : write('aws was run without a command it knows');
  if (service === 'help' || operation === 'help' || parsed.positional.at(-1) === 'help') return read;
  if (!operation) return write(`aws ${service} needs an operation`);
  if (AWS_SECRET_OPS.has(operation)) return secret(`aws ${service} ${operation} returns secret values or credentials`);
  if (service === 'ssm' && /^get-parameters?(-by-path)?$/.test(operation) && has(parsed, '--with-decryption')) return secret('decrypting SSM parameters exposes secret values');
  if (service === 'kms' && operation === 'decrypt') return secret('kms decrypt exposes secret values');
  switch (service) {
    case 's3':
      return operation === 'ls' ? read : write(`aws s3 ${operation} changes or copies objects`);
    case 'configure':
      return ['list', 'list-profiles', 'get'].includes(operation) ? read : write(`aws configure ${operation} changes the local configuration`);
    case 'sso':
      return ['list-accounts', 'list-account-roles'].includes(operation) ? read : write(`aws sso ${operation} signs in or out`);
    case 'sts':
      return ['get-caller-identity', 'get-access-key-info', 'decode-authorization-message'].includes(operation) ? read : write(`aws sts ${operation} issues credentials`);
    case 'ecr-public':
    case 'ecr':
      return AWS_READ_PREFIX.test(operation) ? read : write(`aws ${service} ${operation} changes something`);
    default:
      void sub;
      return AWS_READ_PREFIX.test(operation) || AWS_READ_EXACT.has(operation) ? read : write(`aws ${service} ${operation} changes or starts something`);
  }
}

// gh

const GH_VALUE_FLAGS = new Set(['-R', '--repo', '--hostname', '-X', '--method', '-H', '--header', '-q', '--jq', '-t', '--template', '--cache', '-f', '-F', '--field', '--raw-field', '--input', '--limit', '-L', '--json', '--state', '-s', '--author', '-A', '--branch', '-b', '--workflow', '-w', '--job', '-j']);
const GH_READ_SUB = new Set(['view', 'list', 'status', 'diff', 'checks', 'get', 'search', 'watch', 'item-list', 'field-list', 'check', 'ls']);
const GH_GROUPS = new Set(['pr', 'issue', 'repo', 'release', 'run', 'workflow', 'gist', 'label', 'secret', 'variable', 'project', 'cache', 'ruleset', 'org', 'codespace', 'extension', 'alias', 'ssh-key', 'gpg-key', 'attestation', 'preview']);

function gh(args: string[]): Verdict {
  const parsed = parseArgs(args, GH_VALUE_FLAGS);
  const [group, sub] = parsed.positional;
  if (!group) return has(parsed, '--version', '--help', '-h') ? read : write('gh was run without a command it knows');
  if (group === 'status' || group === 'search' || group === 'version' || group === 'help') return read;
  if (group === 'auth') {
    if (sub === 'status') return has(parsed, '-t', '--show-token') ? secret('gh auth status --show-token prints the token') : read;
    if (sub === 'token') return secret('gh auth token prints the token');
    return write(`gh auth ${sub ?? ''} changes how gh signs in`);
  }
  if (group === 'config') return sub === 'get' || sub === 'list' ? read : write('gh config changes gh settings');
  if (group === 'api') return ghApi(args, parsed);
  if (GH_GROUPS.has(group) && sub && GH_READ_SUB.has(sub)) return read;
  return write(`gh ${group}${sub ? ` ${sub}` : ''} changes something on GitHub or on this machine`);
}

function ghApi(args: string[], parsed: Parsed): Verdict {
  const method = (valueOf(parsed, '-X', '--method') ?? '').toUpperCase();
  const endpoint = parsed.positional[1] ?? '';
  const graphql = endpoint.toLowerCase() === 'graphql';
  if (method && method !== 'GET' && !(graphql && method === 'POST')) return write(`gh api with -X ${method} writes to GitHub`);
  if (graphql) return /\bmutation\b/i.test(args.join(' ')) ? write('a GraphQL mutation writes to GitHub') : read;
  // With a field or a body `gh api` defaults to POST, unless GET is asked for.
  if ((has(parsed, '-f', '-F', '--field', '--raw-field', '--input')) && method !== 'GET') return write('gh api with fields or a body writes to GitHub (it defaults to POST); add -X GET to read');
  return read;
}

// git

const GIT_VALUE_FLAGS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env', '--super-prefix', '--output', '-n', '--max-count', '--format', '--pretty', '--since', '--until', '--author', '--grep', '-S', '-G', '--sort', '--points-at', '--contains', '--merged', '--no-merged', '-L']);
const GIT_READ = new Set([
  'status', 'log', 'show', 'diff', 'blame', 'annotate', 'grep', 'shortlog', 'describe', 'rev-parse', 'rev-list', 'ls-files', 'ls-tree', 'ls-remote', 'cat-file',
  'name-rev', 'merge-base', 'for-each-ref', 'show-ref', 'count-objects', 'whatchanged', 'diff-tree', 'diff-files', 'diff-index', 'show-branch',
  'check-ignore', 'check-attr', 'version', 'help', 'var', 'verify-commit', 'verify-tag', 'range-diff', 'cherry', 'fsck', 'get-tar-commit-id',
]);
const SAFE_GIT_CONFIG = /^(color\.|core\.quotepath=|log\.|i18n\.)/;

function git(args: string[]): Verdict {
  // `-c key=value` can name a program git then runs (core.pager, diff.external, alias.*): only a few keys are plain.
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '-c' || args[i] === '--config-env') {
      if (!SAFE_GIT_CONFIG.test(args[i + 1] ?? '')) return write('git -c can make git run another program');
    }
  }
  const parsed = parseArgs(args, GIT_VALUE_FLAGS);
  const [verb, sub] = parsed.positional;
  if (!verb) return has(parsed, '--version', '--help', '-h') ? read : write('git was run without a command it knows');
  if (GIT_READ.has(verb)) return has(parsed, '--output', '--ext-diff', '--textconv') && verb !== 'cat-file' ? write(`git ${verb} writes a file or runs a program here`) : read;
  const none = parsed.positional.length === 1;
  switch (verb) {
    case 'branch':
      if (has(parsed, '-d', '-D', '-m', '-M', '-c', '-C', '--delete', '--move', '--copy', '-u', '--set-upstream-to', '--unset-upstream', '-f', '--force', '-t', '--track', '--edit-description')) return write('git branch changes branches');
      return none || has(parsed, '-l', '--list', '--show-current', '-a', '-r', '-v', '-vv', '--contains', '--merged', '--no-merged', '--points-at') ? read : write('git branch with a name creates a branch');
    case 'tag':
      if (has(parsed, '-a', '-d', '-f', '-s', '-u', '-m', '-F', '--delete', '--force')) return write('git tag changes tags');
      return none || has(parsed, '-l', '--list', '-n', '--contains', '--merged', '--no-merged', '--points-at') ? read : write('git tag with a name creates a tag');
    case 'remote':
      return none || sub === 'show' || sub === 'get-url' || (has(parsed, '-v') && none) ? read : write('git remote changes remotes');
    case 'config':
      return has(parsed, '--get', '--get-all', '--get-regexp', '--list', '-l', '--show-origin', '--show-scope') && !has(parsed, '--add', '--unset', '--replace-all', '--edit', '-e') ? read : write('git config changes configuration');
    case 'stash':
      return sub === 'list' || sub === 'show' ? read : write('git stash changes the working tree');
    case 'reflog':
      return none || sub === 'show' || sub === 'exists' ? read : write('git reflog changes the log');
    case 'worktree':
      return sub === 'list' ? read : write('git worktree changes worktrees');
    case 'submodule':
      return sub === 'status' || sub === 'summary' ? read : write('git submodule changes the checkout');
    case 'notes':
      return sub === 'list' || sub === 'show' ? read : write('git notes changes notes');
    default:
      return write(`git ${verb} changes the repository or runs another program`);
  }
}

const CLASSIFIERS: Record<string, (args: string[]) => Verdict> = { kubectl, aws, gh, git };

// ---------- the gate ----------

const SHELL_TOOLS = new Set(['bash', 'powershell']);

/** What a refusal tells the agent to do instead of retrying another way. */
const HOW_TO_ENABLE = 'Do not try to get around this (another tool, another spelling of the command). Tell the user what you need and why; they can change it in Settings → CLI tools, or for this workspace only in its Workspace settings.';

/** The same refusal for the user: without the part that tells the agent how to behave. */
export const denialForUser = (text: string): string => text.replace(HOW_TO_ENABLE, 'You can allow it in Settings → CLI tools.');

/**
 * Why this shell call may not run under the user's CLI tool settings, or null when it may. `read-write` tools pass
 * through to the normal approval gate; a `disabled` tool is refused; a `read-only` tool is refused for any command
 * that changes something or reads secret values.
 */
export function cliToolDenial(
  toolName: string,
  input: Record<string, unknown>,
  settings: Record<string, CliToolSetting> | undefined,
  scopeId?: string | null,
): string | null {
  if (!SHELL_TOOLS.has(toolName)) return null;
  const command = typeof input.command === 'string' ? input.command : '';
  if (!command) return null;
  for (const call of cliInvocations(command)) {
    const def = cliToolDef(call.tool);
    const mode = cliToolMode(settings, call.tool, scopeId);
    if (mode === 'read-write') continue;
    if (mode === 'disabled') return `${def?.name ?? call.tool} is disabled for sessions. ${HOW_TO_ENABLE}`;
    if (call.access === 'write') return `${def?.name ?? call.tool} is set to read-only for sessions and \`${call.command}\` is not a read: ${call.reason}. ${HOW_TO_ENABLE}`;
    if (call.access === 'secret') return `${def?.name ?? call.tool} is set to read-only for sessions and \`${call.command}\` would show secret values: ${call.reason}. ${HOW_TO_ENABLE}`;
  }
  return null;
}
