import fs from 'node:fs';
import path from 'node:path';

export const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..');

/** A throwaway directory inside the repository (the sandbox blocks the OS temp area). */
export function tempDir(prefix: string): string {
  const base = path.join(repoRoot, '.test-tmp');
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, prefix));
}

/**
 * Removes a test folder or a copied fixture, retrying while a process that was just stopped still holds a file
 * in it (Windows answers EBUSY/EPERM for a moment after the engine exits). Await `harness.stop()` first: the
 * retries only ride out the last moment of the exit, they do not replace waiting for it.
 */
export function removeTempDir(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
