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
 * masking until a store is set, which is the honest default.
 */
let active: SecretStore | null = null;

export function setSecretStore(store: SecretStore | null): void {
  active = store;
}

/** The text with every stored value masked; identity when no store is set. */
export function redactText(text: string): string {
  return active?.redact(text) ?? text;
}

/**
 * The same masking over every string inside `value`. Called on the way out to
 * the UI (events and the persisted timeline), so a value a command printed never
 * lands in the chat, in the replay buffer, or in the session timeline on disk.
 */
export function redactValue<T>(value: T): T {
  if (!active?.hasRedactions()) return value;
  return walk(value, 0) as T;
}

function walk(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return value.length > MAX_SCAN ? value : active!.redact(value);
  if (value === null || typeof value !== 'object' || depth >= 6) return value;
  if (Array.isArray(value)) return value.map((entry) => walk(entry, depth + 1));
  // Only plain objects are walked: a Buffer or a Date would be destroyed by it.
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) out[key] = walk(entry, depth + 1);
  return out;
}
