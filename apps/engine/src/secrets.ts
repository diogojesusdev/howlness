import fs from 'node:fs';
import path from 'node:path';
import type { SecretInfo, SecretsState } from '@howlness/protocol';
import { paths } from './paths.js';

// Secrets the user gives their sessions without typing them in the chat. A
// session only ever sees the NAME: the value is put in the environment of the
// engine process (so the agent's shell commands can use `$NAME`), and every
// appearance of it in what a session prints is masked before it is saved or
// shown. The file lives in the data folder, outside every repo, is written
// owner-only, and is never sent to the UI: the API lists names only.
export const MAX_SECRETS = 50;
export const MAX_VALUE = 8000;
/** Shorter values would also match ordinary words, so they are not masked in the output. */
const MIN_REDACT = 6;
/** Longer strings are not scanned: they are base64 images in tool results, not text. */
const MAX_SCAN = 400_000;
const NAME = /^[A-Z][A-Z0-9_]{1,63}$/;
/** Names that would break the engine or its shell commands if replaced. */
const RESERVED = /^(PATH|PATHEXT|HOME|USER|USERNAME|USERPROFILE|APPDATA|LOCALAPPDATA|HOMEDRIVE|HOMEPATH|TEMP|TMP|TMPDIR|SYSTEMROOT|WINDIR|COMSPEC|SHELL|PWD|OLDPWD|PROGRAMFILES|PSMODULEPATH|HOWLNESS_.*|OPENROUTER_API_KEY|DEEPSEEK_API_KEY|PI_.*|NODE_.*|NPM_.*|LD_.*|DYLD_.*)$/;

interface StoredSecret {
  value: string;
  updatedAt: string;
}

/** A refusal the user can fix: the router answers 400 and shows the message. */
const fail = (message: string) => Object.assign(new Error(message), { status: 400 });

export function normalizeSecretName(raw: unknown): string {
  const name = String(raw ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!NAME.test(name)) throw fail('The name must be 2-64 characters: capital letters, digits and "_", starting with a letter (for example GITHUB_TOKEN)');
  if (RESERVED.test(name)) throw fail(`${name} is used by the system: pick another name`);
  return name;
}

/** The file: secrets of every workspace (by scope id), plus the older ones saved before secrets were per workspace. */
interface SecretFile {
  version: 2;
  /** Saved before secrets belonged to a workspace: they still apply in every workspace. */
  global: Record<string, StoredSecret>;
  scopes: Record<string, Record<string, StoredSecret>>;
}

/** A name with where it lives: the workspace's own, or an older one every workspace shares. */
export type ScopedSecretInfo = SecretInfo & { shared?: boolean };

export class SecretStore {
  #file: string;
  #cache: SecretFile | null = null;
  #redactors: Array<[string, string]> | null = null;
  /** What the environment held before a stored secret took the name over. */
  #previous = new Map<string, string | undefined>();
  #applied = false;

  constructor(file = path.join(paths.root(), 'secrets.json')) {
    this.#file = file;
  }

  get file(): string {
    return this.#file;
  }

  #read(): SecretFile {
    if (this.#cache) return this.#cache;
    let data: unknown = null;
    try {
      data = JSON.parse(fs.readFileSync(this.#file, 'utf8')) as unknown;
    } catch {
      data = null;
    }
    const record = data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : {};
    // The first file held one flat list: those stay shared by every workspace.
    this.#cache = record.version === 2
      ? { version: 2, global: (record.global ?? {}) as Record<string, StoredSecret>, scopes: (record.scopes ?? {}) as SecretFile['scopes'] }
      : { version: 2, global: record as Record<string, StoredSecret>, scopes: {} };
    return this.#cache;
  }

  #write(data: SecretFile): void {
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    fs.writeFileSync(this.#file, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    try {
      fs.chmodSync(this.#file, 0o600);
    } catch {
      // Windows only understands read-only here; the file is already in the data folder
    }
    this.#cache = data;
    this.#redactors = null;
    if (this.#applied) this.#syncEnv();
  }

  /** The secrets a workspace sees: the shared older ones, then its own (which win on a shared name). */
  #visible(scopeId: string | null): Record<string, StoredSecret & { shared?: boolean }> {
    const data = this.#read();
    const shared = Object.fromEntries(Object.entries(data.global).map(([name, secret]) => [name, { ...secret, shared: true }]));
    return { ...shared, ...(scopeId ? data.scopes[scopeId] ?? {} : {}) };
  }

  /** Every stored value, oldest first, so the newest of a name two workspaces share is the one left. */
  #all(): Array<[string, StoredSecret]> {
    const data = this.#read();
    return [...Object.entries(data.global), ...Object.values(data.scopes).flatMap((list) => Object.entries(list))]
      .sort((a, b) => a[1].updatedAt.localeCompare(b[1].updatedAt));
  }

  /**
   * Put every stored value in the engine's environment, so a session's shell
   * commands can use `$NAME`. A name that already had a value keeps its restore
   * point, so deleting the secret puts the original back instead of losing it.
   * The environment is the engine's own (the Copilot CLI serves every session from
   * one process), so it holds every workspace's values; a session is told only its own names.
   */
  applyEnv(): void {
    this.#applied = true;
    this.#syncEnv();
  }

  #syncEnv(): void {
    const data = this.env();
    for (const [name, value] of Object.entries(data)) {
      if (!this.#previous.has(name)) this.#previous.set(name, process.env[name]);
      process.env[name] = value;
    }
    for (const [name, before] of [...this.#previous]) {
      if (name in data) continue;
      if (before === undefined) delete process.env[name];
      else process.env[name] = before;
      this.#previous.delete(name);
    }
  }

  /** Names a workspace sees and when each was saved; never the values. */
  list(scopeId: string | null = null): ScopedSecretInfo[] {
    return Object.entries(this.#visible(scopeId))
      .map(([name, secret]) => ({ name, updatedAt: secret.updatedAt, ...(secret.shared ? { shared: true } : {}) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  names(scopeId: string | null = null): string[] {
    return this.list(scopeId).map((secret) => secret.name);
  }

  /** One value, for the user's own eyes in the app (the agent only ever gets the name). */
  value(scopeId: string | null, rawName: unknown): string | null {
    const name = String(rawName ?? '').trim().toUpperCase();
    return this.#visible(scopeId)[name]?.value ?? null;
  }

  /** Saves a workspace's secret; a shared older one of the same name is updated where it is. */
  set(rawName: unknown, value: unknown, scopeId: string | null = null): SecretInfo {
    const name = normalizeSecretName(rawName);
    const text = String(value ?? '').replace(/\r?\n$/, '');
    if (!text.trim()) throw fail('The value is empty');
    if (text.length > MAX_VALUE) throw fail(`The value is too long (more than ${MAX_VALUE} characters)`);
    const data = this.#read();
    const updatedAt = new Date().toISOString();
    const inScope = scopeId ? data.scopes[scopeId] ?? {} : null;
    if (!inScope || (data.global[name] && !inScope[name])) {
      if (!data.global[name] && Object.keys(data.global).length >= MAX_SECRETS) throw fail(`At most ${MAX_SECRETS} secrets can be stored: delete one first`);
      this.#write({ ...data, global: { ...data.global, [name]: { value: text, updatedAt } } });
      return { name, updatedAt };
    }
    if (!inScope[name] && Object.keys(inScope).length >= MAX_SECRETS) throw fail(`At most ${MAX_SECRETS} secrets can be stored: delete one first`);
    this.#write({ ...data, scopes: { ...data.scopes, [scopeId!]: { ...inScope, [name]: { value: text, updatedAt } } } });
    return { name, updatedAt };
  }

  delete(rawName: unknown, scopeId: string | null = null): boolean {
    const name = String(rawName ?? '').trim().toUpperCase();
    const data = this.#read();
    const own = scopeId ? data.scopes[scopeId] : undefined;
    if (own?.[name]) {
      const { [name]: _removed, ...rest } = own;
      this.#write({ ...data, scopes: { ...data.scopes, [scopeId!]: rest } });
      return true;
    }
    if (!data.global[name]) return false;
    const { [name]: _removed, ...rest } = data.global;
    this.#write({ ...data, global: rest });
    return true;
  }

  /** For the environment of the engine (and so of every shell command). */
  env(): Record<string, string> {
    return Object.fromEntries(this.#all().map(([name, secret]) => [name, secret.value]));
  }

  #redactorList(): Array<[string, string]> {
    if (this.#redactors) return this.#redactors;
    const found: Array<[string, string]> = [];
    for (const [name, secret] of this.#all()) {
      if (secret.value.length < MIN_REDACT) continue;
      const mask = `***${name}***`;
      // The value also appears escaped inside JSON text (quotes, backslashes, line breaks)
      for (const form of new Set([secret.value, JSON.stringify(secret.value).slice(1, -1)])) found.push([form, mask]);
    }
    this.#redactors = found.sort((a, b) => b[0].length - a[0].length);
    return this.#redactors;
  }

  hasRedactions(): boolean {
    return this.#redactorList().length > 0;
  }

  /** The text with every stored value masked. */
  redact(text: string): string {
    if (!text) return text;
    let out = text;
    for (const [form, mask] of this.#redactorList()) if (out.includes(form)) out = out.split(form).join(mask);
    return out;
  }

  state(scopeId: string | null = null): SecretsState {
    return { secrets: this.list(scopeId), max: MAX_SECRETS, store: this.#file };
  }
}

/**
 * The store the outbound paths read from. The engine has one (built in main);
 * tests and tools that import the timeline or the event bus on their own get no
 * stored-value masking until a store is set (credential patterns are masked regardless).
 */
let active: SecretStore | null = null;

export function setSecretStore(store: SecretStore | null): void {
  active = store;
}

/**
 * Credentials the user never stored (ADR-0081): only fragments that are unmistakably a credential are masked, with
 * pure local string work. A discovered value is masked and forgotten; it is never added to the store.
 */
const MASK = '***REDACTED***';
/** Cheap gate: ordinary output has none of these, so none of the patterns below run on it. */
const TRIGGER = /:\/\/|uthorization|api-key|assword|passwd|pwd|secret|api_?key|token|gh[pousr]_|github_pat_|sk-(?:or|ant|proj)-|PRIVATE KEY/i;
const URL_CREDENTIAL = /\b((?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|mariadb|rediss?|amqps?|mssql|sqlserver):\/\/[^\s:@/?#'"]*:)([^\s'"/]+)@/gi;
const AUTH_HEADER = /((?:proxy-)?authorization["']?\s*[:=]\s*["']?(?:bearer|basic|token)\s+)([A-Za-z0-9\-._~+/]{8,}=*)/gi;
const API_KEY_HEADER = /(x-api-key["']?\s*[:=]\s*["']?)([A-Za-z0-9\-._~+/]{8,}=*)/gi;
const KNOWN_TOKEN = /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-or-[A-Za-z0-9_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|sk-proj-[A-Za-z0-9_-]{20,})/g;
const PRIVATE_KEY = /(-----BEGIN [A-Z ]*PRIVATE KEY-----)[A-Za-z0-9+/=\s\\]{40,}?(-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const ASSIGNMENT = /(["']?\b(?:password|passwd|pwd|client[_-]?secret|api[_-]?key|access[_-]?token|refresh[_-]?token)["']?\s*[:=]\s*["']?)([^\s"'&;,)}\]]{8,})/gi;
const PLACEHOLDER = /^(?:[<$%{[*]|\.{2,}|x{3,}$)|changeme|change[-_]me|example|dummy|placeholder|redacted|your[-_]|\*\*\*|^(?:null|undefined|true|false|none|nil|password|secret|token|string|value)$/i;

/** A value that stands for a credential rather than being one: a placeholder, a variable reference, a word or a code expression. */
function isPlaceholder(value: string): boolean {
  if (PLACEHOLDER.test(value)) return true;
  if (/^%[A-Za-z_]\w*%$/.test(value)) return true;
  return false;
}

/** `user2.password`, `options?.token`, `config.keys[0]`: a chain of names ending in a word or an index. */
const MEMBER_CHAIN = /^[A-Za-z_$]+\d*(?:[?!]?\.#?[A-Za-z_$]+\d*)*(?:[?!]?\.#?[A-Za-z_$]+|(?:\?\.)?\[\d*)$/;
/** For an assignment only: plain words, dotted names (`process.env.DB_PASS`) and member chains read as code, not as a secret. */
const looksLikeCode = (value: string, quoted: boolean): boolean => /^[A-Za-z_][A-Za-z_.]*$/.test(value) || /[(`]/.test(value)
  || (!quoted && (/^this\./.test(value) || MEMBER_CHAIN.test(value)));
/** `PWD=/home/me/app`: the shell's working directory, not a password. */
const isWorkingDir = (head: string, value: string): boolean => /\bpwd["']?\s*[:=]\s*["']?$/i.test(head) && /^(?:[A-Za-z]:[\\/]|~?\/)/.test(value);

/** The text with unstored but unmistakable credentials masked; the surrounding output is kept. */
export function maskCredentials(text: string): string {
  if (!text || text.length > MAX_SCAN || !TRIGGER.test(text)) return text;
  let out = text;
  if (out.includes('://')) {
    out = out.replace(URL_CREDENTIAL, (match, head: string, password: string) => (password.length < 4 || isPlaceholder(password) ? match : `${head}${MASK}@`));
  }
  out = out.replace(AUTH_HEADER, (match, head: string, value: string) => (isPlaceholder(value) ? match : `${head}${MASK}`));
  out = out.replace(API_KEY_HEADER, (match, head: string, value: string) => (isPlaceholder(value) ? match : `${head}${MASK}`));
  out = out.replace(KNOWN_TOKEN, MASK);
  out = out.replace(PRIVATE_KEY, (_match, begin: string, end: string) => `${begin}\n${MASK}\n${end}`);
  out = out.replace(ASSIGNMENT, (match, head: string, value: string) => (isPlaceholder(value) || looksLikeCode(value, /["']$/.test(head)) || isWorkingDir(head, value) ? match : `${head}${MASK}`));
  return out;
}

/** The text with every stored value masked, then every unmistakable credential; no store is needed for the second. */
export function redactText(text: string): string {
  return maskCredentials(active ? active.redact(text) : text);
}

/**
 * The same masking over every string inside `value`. Called on the way out to
 * the UI (events and the persisted timeline), so a value a command printed never
 * lands in the chat, in the replay buffer, or in the session timeline on disk.
 * Untouched branches are returned as they came, so ordinary events cost no copy.
 */
export function redactValue<T>(value: T): T {
  return walk(value, 0) as T;
}

function walk(value: unknown, depth: number): unknown {
  if (typeof value === 'string') {
    if (value.length > MAX_SCAN) return value;
    return maskCredentials(active ? active.redact(value) : value);
  }
  if (value === null || typeof value !== 'object' || depth >= 6) return value;
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((entry) => {
      const masked = walk(entry, depth + 1);
      if (masked !== entry) changed = true;
      return masked;
    });
    return changed ? next : value;
  }
  // Only plain objects are walked: a Buffer or a Date would be destroyed by it.
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  let out: Record<string, unknown> | null = null;
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const masked = walk(entry, depth + 1);
    if (masked !== entry) (out ??= { ...(value as Record<string, unknown>) })[key] = masked;
  }
  return out ?? value;
}
