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
const RESERVED = /^(PATH|PATHEXT|HOME|USER|USERNAME|USERPROFILE|APPDATA|LOCALAPPDATA|HOMEDRIVE|HOMEPATH|TEMP|TMP|TMPDIR|SYSTEMROOT|WINDIR|COMSPEC|SHELL|PWD|OLDPWD|PROGRAMFILES|PSMODULEPATH|HOWLNESS_.*|OPENROUTER_API_KEY|PI_.*|NODE_.*|NPM_.*|LD_.*|DYLD_.*)$/;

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

export class SecretStore {
  #file: string;
  #cache: Record<string, StoredSecret> | null = null;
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

  #read(): Record<string, StoredSecret> {
    if (this.#cache) return this.#cache;
    try {
      const data = JSON.parse(fs.readFileSync(this.#file, 'utf8')) as unknown;
      this.#cache = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, StoredSecret>) : {};
    } catch {
      this.#cache = {};
    }
    return this.#cache;
  }

  #write(data: Record<string, StoredSecret>): void {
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

  /**
   * Put every stored value in the engine's environment, so a session's shell
   * commands can use `$NAME`. A name that already had a value keeps its restore
   * point, so deleting the secret puts the original back instead of losing it.
   */
  applyEnv(): void {
    this.#applied = true;
    this.#syncEnv();
  }

  #syncEnv(): void {
    const data = this.#read();
    for (const [name, secret] of Object.entries(data)) {
      if (!this.#previous.has(name)) this.#previous.set(name, process.env[name]);
      process.env[name] = secret.value;
    }
    for (const [name, before] of [...this.#previous]) {
      if (name in data) continue;
      if (before === undefined) delete process.env[name];
      else process.env[name] = before;
      this.#previous.delete(name);
    }
  }

  /** Names and when each was saved; never the values. */
  list(): SecretInfo[] {
    return Object.entries(this.#read())
      .map(([name, secret]) => ({ name, updatedAt: secret.updatedAt }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  names(): string[] {
    return this.list().map((secret) => secret.name);
  }

  set(rawName: unknown, value: unknown): SecretInfo {
    const name = normalizeSecretName(rawName);
    const text = String(value ?? '').replace(/\r?\n$/, '');
    if (!text.trim()) throw fail('The value is empty');
    if (text.length > MAX_VALUE) throw fail(`The value is too long (more than ${MAX_VALUE} characters)`);
    const data = this.#read();
    if (!data[name] && Object.keys(data).length >= MAX_SECRETS) throw fail(`At most ${MAX_SECRETS} secrets can be stored: delete one first`);
    const updatedAt = new Date().toISOString();
    this.#write({ ...data, [name]: { value: text, updatedAt } });
    return { name, updatedAt };
  }

  delete(rawName: unknown): boolean {
    const name = String(rawName ?? '').trim().toUpperCase();
    const { [name]: removed, ...rest } = this.#read();
    if (!removed) return false;
    this.#write(rest);
    return true;
  }

  /** For the environment of the engine (and so of every shell command). */
  env(): Record<string, string> {
    return Object.fromEntries(Object.entries(this.#read()).map(([name, secret]) => [name, secret.value]));
  }

  #redactorList(): Array<[string, string]> {
    if (this.#redactors) return this.#redactors;
    const found: Array<[string, string]> = [];
    for (const [name, secret] of Object.entries(this.#read())) {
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

  state(): SecretsState {
    return { secrets: this.list(), max: MAX_SECRETS, store: this.#file };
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
