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

/** What the desktop shell names its user-data folder (Electron's `userData`); its engine gets it as HOWLNESS_DATA_DIR. */
const SHELL_APP_ID = 'com.howlness.app';

function appDataBase(): string {
  if (process.platform === 'win32') return process.env.APPDATA ?? os.homedir();
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config');
}

/** The data folders of a real install: the engine's own default, and the one the desktop shell hands it. */
export const realDataDirs = (): string[] => [path.join(appDataBase(), APP_NAME), path.join(appDataBase(), SHELL_APP_ID)];

/** True under a test runner. Vitest sets VITEST in its workers, and the engines they spawn inherit it. */
export const underTestRunner = (): boolean => Boolean(process.env.VITEST);

const sameFolder = (a: string, b: string): boolean => {
  const [x, y] = [path.resolve(a), path.resolve(b)];
  return process.platform === 'linux' ? x === y : x.toLowerCase() === y.toLowerCase();
};

/**
 * Under a test runner, refuses the user's real folders: a test that reaches `~/.howlness` or the app's data folder
 * writes fixtures into what the user owns (it once replaced their Kubernetes MCP entry), so it fails loudly instead.
 * `chosen` is the folder the environment named, or null when it named none and the default would apply. Only the folder
 * itself is refused, not what lies below it: a worktree of the app itself sits under `%APPDATA%/com.howlness.app`,
 * and its tests build their scratch folders there.
 */
export function refuseRealFolderInTests(what: string, variable: string, chosen: string | null, reals: string[]): void {
  if (!underTestRunner()) return;
  if (chosen === null) {
    throw new Error(`${what} would be ${reals[0]}, the real folder, because ${variable} is not set under a test runner. Point ${variable} at a temporary folder.`);
  }
  const real = reals.find((folder) => sameFolder(chosen, folder));
  if (real) throw new Error(`${what} is ${real}, the real folder, because ${variable} names it. A test must use a temporary folder.`);
}

/** Root for everything the app writes (sessions, clones, ledger). */
export function dataDir(): string {
  const fromEnv = process.env.HOWLNESS_DATA_DIR?.trim();
  const reals = realDataDirs();
  refuseRealFolderInTests('The data folder', 'HOWLNESS_DATA_DIR', fromEnv ? path.resolve(fromEnv) : null, reals);
  return fromEnv ? path.resolve(fromEnv) : reals[0];
}

export const paths = {
  root: () => dataDir(),
  settings: () => path.join(dataDir(), 'settings.json'),
  scopes: () => path.join(dataDir(), 'scopes.json'),
  sessionsDir: () => path.join(dataDir(), 'sessions'),
  sessionIndex: () => path.join(dataDir(), 'sessions', 'index.json'),
  /** The Sessions Tracker's last grouping and activity window (ADR-0111). */
  sessionTracker: () => path.join(dataDir(), 'session-tracker.json'),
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
  /** The groups of "Review all with AI" (ADR-0065), and the folder each group's comparing session writes into. */
  reviewGroupsIndex: () => path.join(dataDir(), 'reviews', 'groups.json'),
  reviewGroupDir: (groupId: string) => path.join(dataDir(), 'reviews', 'groups', groupId),
  /** What deleted review sessions cost, kept per review and group so their totals do not drop. */
  reviewCostBank: () => path.join(dataDir(), 'reviews', 'cost.json'),
  ledger: () => path.join(dataDir(), 'ledger.json'),
  dailySpend: () => path.join(dataDir(), 'daily-spend.json'),
  /** One line per model call and turn: numbers, ids and tool kinds only, never text (docs/COST-METRICS.md). */
  usageLedger: () => path.join(dataDir(), 'usage'),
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
