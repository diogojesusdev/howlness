import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export const APP_NAME = 'howlness';
export const VERSION = '0.1.0';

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
  runs: () => path.join(dataDir(), 'runs'),
  runDir: (scopeId: string) => path.join(dataDir(), 'runs', scopeId),
  reviews: () => path.join(dataDir(), 'reviews'),
  reviewsIndex: () => path.join(dataDir(), 'reviews', 'index.json'),
  ledger: () => path.join(dataDir(), 'ledger.json'),
  logs: () => path.join(dataDir(), 'logs'),
  presets: () => path.join(dataDir(), 'presets.json'),
  scratch: () => path.join(dataDir(), 'scratch'),
};

/** Unique per engine process: the UI notices a restart when it changes. */
export const BOOT_ID = crypto.randomBytes(6).toString('hex');

export const randomToken = () => crypto.randomBytes(24).toString('base64url');

/** Short, stable, filesystem-safe id. */
export const shortId = (prefix: string) => `${prefix}_${crypto.randomBytes(6).toString('hex')}`;

export const uuid = () => crypto.randomUUID();
