import fs from 'node:fs';
import path from 'node:path';

export const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..');

/** A throwaway directory inside the repository (the sandbox blocks the OS temp area). */
export function tempDir(prefix: string): string {
  const base = path.join(repoRoot, '.test-tmp');
  fs.mkdirSync(base, { recursive: true });
  return fs.mkdtempSync(path.join(base, prefix));
}
