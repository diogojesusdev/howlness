import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from '../helpers/tmp.js';

export const FIXTURES = path.resolve(import.meta.dirname, '..', 'fixtures', 'openspec');

/** A writable copy of a fixture folder (fixtures themselves are never written). */
export function copyFixture(name: 'tdd-store' | 'default-schema' | 'not-openspec'): string {
  const dir = tempDir(`openspec-${name}-`);
  fs.cpSync(path.join(FIXTURES, name), dir, { recursive: true });
  return dir;
}

export function capture(name: string): string {
  return fs.readFileSync(path.join(FIXTURES, 'cli-2.3', name), 'utf8');
}
