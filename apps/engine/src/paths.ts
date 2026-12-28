import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

export const APP_NAME = 'howlness';
/** The published payload's package names: their version is the release number, not a source placeholder. */
const PAYLOAD_PACKAGES = new Set(['howlness-app', 'howlness-app-copilot']);

interface OwnVersion {
  version: string;
  packaged: boolean;
}

/**
 * The version this engine ships in: the published payload stamps it into its package.json (the release number), so
 * the nearest howlness package.json above this module wins. A source checkout reads its own workspace package.json
 * (apps/engine), which holds only a placeholder version rather than a release number.
 */
function readVersion(): OwnVersion {
  try {
    let dir = path.dirname(fileURLToPath(import.meta.url));
    for (let depth = 0; depth < 6; depth += 1) {
      const file = path.join(dir, 'package.json');
      if (fs.existsSync(file)) {
        const pkg = JSON.parse(fs.readFileSync(file, 'utf8')) as { name?: string; version?: string };
        if (pkg.version && /^(@howlness\/|howlness)/.test(pkg.name ?? '')) {
          return { version: pkg.version, packaged: PAYLOAD_PACKAGES.has(pkg.name ?? '') };
        }
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    // fall through to the source default
  }
  return { version: '0.1.0', packaged: false };
}

const own = readVersion();

export const VERSION = own.version;
/**
 * True when this engine runs from a source checkout rather than a published payload: its own version is then only the
 * package placeholder, and the page asks GitHub for the latest published release to show a real version.
 */
export const DEV_BUILD = !own.packaged;

/** Root for everything the app writes (sessions, clones, ledger). */
export function dataDir(): string {
  const fromEnv = process.env.HOWLNESS_DATA_DIR?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  if (process.platform === 'win32') return path.join(process.env.APPDATA ?? os.homedir(), APP_NAME);
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', APP_NAME);
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'), APP_NAME);
}

export const paths = {
  root: () => dataDir(),
  settings: () => path.join(dataDir(), 'settings.json'),
  scopes: () => path.join(dataDir(), 'scopes.json'),
  sessionsDir: () => path.join(dataDir(), 'sessions'),
  sessionIndex: () => path.join(dataDir(), 'sessions', 'index.json'),
  piSessions: () => path.join(dataDir(), 'sessions', 'pi'),
  sessionMeta: (id: string) => path.join(dataDir(), 'sessions', `${id}.meta.json`),
  /** The text of the artifacts a session published, one folder per artifact. Never inside a scope. */
  sessionArtifacts: (id: string) => path.join(dataDir(), 'artifacts', id),
  /** The artifact collection of one repo or folder: `index.json` plus one folder per artifact. Never inside a scope. */
  repoArtifacts: (scopeId: string) => path.join(dataDir(), 'repo-artifacts', scopeId),
  attachments: () => path.join(dataDir(), 'attachments'),
  attachmentsIndex: () => path.join(dataDir(), 'attachments', 'index.json'),
  repos: () => path.join(dataDir(), 'repos'),
  clones: () => path.join(dataDir(), 'repos', 'clones'),
  worktrees: () => path.join(dataDir(), 'repos', 'worktrees'),
  /** The user's My Notes, one markdown file per scope. Never inside a scope. */
  notes: () => path.join(dataDir(), 'notes'),
  /** What the agents remember of a scope, one JSON file per scope. Never inside a scope. */
  memory: () => path.join(dataDir(), 'memory'),
  /** What the agents know about the user: notes and a glossary, shared by every scope. Not in `memory/`, so no scope id can collide with it. */
  userMemory: () => path.join(dataDir(), 'user-memory.json'),
  runs: () => path.join(dataDir(), 'runs'),
  runDir: (scopeId: string) => path.join(dataDir(), 'runs', scopeId),
  reviews: () => path.join(dataDir(), 'reviews'),
  reviewsIndex: () => path.join(dataDir(), 'reviews', 'index.json'),
  ledger: () => path.join(dataDir(), 'ledger.json'),
  logs: () => path.join(dataDir(), 'logs'),
  presets: () => path.join(dataDir(), 'presets.json'),
  scratch: () => path.join(dataDir(), 'scratch'),
  /** One folder per multi-repo workspace: its own sessions run there and its shared instructions live there. */
  multiRepo: () => path.join(dataDir(), 'multi-repo'),
};

/** Unique per engine process: the UI notices a restart when it changes. */
export const BOOT_ID = crypto.randomBytes(6).toString('hex');

export const randomToken = () => crypto.randomBytes(24).toString('base64url');

/** Short, stable, filesystem-safe id. */
export const shortId = (prefix: string) => `${prefix}_${crypto.randomBytes(6).toString('hex')}`;

export const uuid = () => crypto.randomUUID();
