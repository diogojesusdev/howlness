import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDir, refuseRealFolderInTests } from './paths.js';

/**
 * `~/.howlness`: the home of what the user adds to howlness (agents, skills, MCP servers, agentic hooks), kept apart from
 * the app's own state in the data folder. The desktop shell passes it as HOWLNESS_HOME. An engine started with only
 * HOWLNESS_DATA_DIR (a dev server, a test) keeps its home inside that folder, so it never touches the user's real one.
 */
export function howlnessHome(): string {
  const real = path.join(os.homedir(), '.howlness');
  const fromEnv = process.env.HOWLNESS_HOME?.trim();
  if (fromEnv) {
    refuseRealFolderInTests('The howlness home', 'HOWLNESS_HOME', path.resolve(fromEnv), [real]);
    return path.resolve(fromEnv);
  }
  if (process.env.HOWLNESS_DATA_DIR?.trim()) return path.join(dataDir(), 'home');
  refuseRealFolderInTests('The howlness home', 'HOWLNESS_DATA_DIR', null, [real]);
  return real;
}

/** `~/.howlness/customize`: agents, skills, MCP servers and agentic hooks. */
export const customizeDir = (): string => path.join(howlnessHome(), 'customize');

/** What moved from the data folder to `~/.howlness/customize` (same relative name on both sides). */
const MOVED = ['agents', 'skills', 'mcp.json'] as const;
export type MovedResource = (typeof MOVED)[number];

const markerFile = (): string => path.join(customizeDir(), '.migrated.json');

/**
 * Where a user resource is read and written. The home copy once it exists; before that, while the one-time copy has
 * not run (or failed), the data folder's copy, so nothing the user had disappears.
 */
export function userResourcePath(name: MovedResource): string {
  const target = path.join(customizeDir(), name);
  if (fs.existsSync(target)) return target;
  const legacy = path.join(dataDir(), name);
  if (!fs.existsSync(markerFile()) && fs.existsSync(legacy)) return legacy;
  return target;
}

export interface HomeMigration {
  copied: MovedResource[];
  /** Why the copy stopped; the old folder is still read then. */
  error?: string;
}

/**
 * Copies agents, skills and mcp.json from the data folder into `~/.howlness/customize` once, never over something
 * already there, and writes a marker. The originals are left as they are, as a fallback.
 */
export function migrateToHome(): HomeMigration {
  const copied: MovedResource[] = [];
  if (fs.existsSync(markerFile())) return { copied };
  try {
    fs.mkdirSync(customizeDir(), { recursive: true });
    for (const name of MOVED) {
      const from = path.join(dataDir(), name);
      const to = path.join(customizeDir(), name);
      if (!fs.existsSync(from) || fs.existsSync(to)) continue;
      fs.cpSync(from, to, { recursive: true, errorOnExist: false, force: false });
      copied.push(name);
    }
    fs.writeFileSync(markerFile(), `${JSON.stringify({ migratedAt: new Date().toISOString(), from: dataDir(), copied }, null, 2)}\n`);
    return { copied };
  } catch (error) {
    return { copied, error: error instanceof Error ? error.message : String(error) };
  }
}
