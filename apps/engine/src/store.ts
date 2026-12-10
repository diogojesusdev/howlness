import fs from 'node:fs';
import path from 'node:path';

/** Read JSON, returning `fallback` when missing or corrupt. */
export function readJson<T>(file: string, fallback: T): T {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    return data as T;
  } catch {
    return fallback;
  }
}

/** Atomic write: temp file + rename, creating parent directories. */
export function writeJson(file: string, data: unknown, pretty = true): void {
  writeFileAtomic(file, `${JSON.stringify(data, null, pretty ? 2 : 0)}\n`);
}

/** Error codes Windows returns while another process (a sync client, antivirus, a reader) holds the target open. */
const TRANSIENT_RENAME = new Set(['EPERM', 'EACCES', 'EBUSY']);
let tempSerial = 0;

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Renames `from` over `to`, retrying for up to about a second when the failure is one Windows gives for a file that
 * is briefly held open. Any other error, or the last transient one, is thrown.
 */
export function renameWithRetry(from: string, to: string, rename: (from: string, to: string) => void = fs.renameSync, attempts = 10): void {
  for (let attempt = 1; ; attempt += 1) {
    try {
      rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!code || !TRANSIENT_RENAME.has(code) || attempt >= attempts) throw error;
      pause(Math.min(20 * attempt, 200));
    }
  }
}

/** Writes `text` to a unique temp file next to `file`, then renames it into place. A failed write leaves no temp file. */
export function writeFileAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  tempSerial += 1;
  const tmp = `${file}.${process.pid}.${Date.now()}.${tempSerial}.tmp`;
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    renameWithRetry(tmp, file);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
}

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

/** Serialises async work per key (one prompt at a time per session, etc.). */
export class KeyedQueue {
  #chains = new Map<string, Promise<unknown>>();

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.#chains.get(key) ?? Promise.resolve();
    const next = previous.then(task, task);
    this.#chains.set(key, next.catch(() => undefined));
    return next;
  }
}

export function nowIso(): string {
  return new Date().toISOString();
}
