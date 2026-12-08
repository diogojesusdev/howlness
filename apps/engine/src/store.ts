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
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, pretty ? 2 : 0)}\n`, 'utf8');
  fs.renameSync(tmp, file);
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
