import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { LocalEnvStatus, Scope } from '@howlness/protocol';
import { paths } from '../paths.js';
import { MANIFEST, RUNBOOK, type EnvCheckout, type LocalEnvs } from './localenv.js';

/**
 * The environment of a workspace (a folder or a repo): the same env.json /
 * RUNBOOK.md model as a change, without a change. It lives in
 * `<data dir>/env/<scopeId>/`; the folders whose commands may run and whose
 * files a link may write are the workspace's own folder and its worktrees.
 *
 * A workspace that ran before this model has a `runs/<scopeId>/profile.json`
 * and `run.json` written by the discovery agent. They are read once, turned
 * into an env.json and a RUNBOOK.md, and never written again: the old files
 * stay where they are, so going back to an older version still works.
 */

const MAX_RUNBOOK = 512 * 1024;
const MAX_LEGACY = 64 * 1024;
const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

export const textEtag = (text: string) => crypto.createHash('sha1').update(text).digest('hex');

/** `<data dir>/env/<scopeId>`: env.json, RUNBOOK.md and one log per service. */
export const workspaceEnvDir = (scopeId: string) => path.join(paths.root(), 'env', scopeId);

/** The folders a workspace environment may run commands in and write link files to. */
export function workspaceCheckouts(scope: Scope): EnvCheckout[] {
  const checkouts: EnvCheckout[] = [];
  if (scope.path) checkouts.push({ dir: scope.path, repo: scope.repo ?? scope.label });
  const root = path.join(paths.worktrees(), scope.id);
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    entries = [];
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory()) checkouts.push({ dir: path.join(root, entry.name), repo: `${scope.repo ?? scope.label}@${entry.name}` });
  }
  return checkouts;
}

export const workspaceKey = (scope: Scope) => scope.id;

/**
 * The workspace environment as env.json describes it, probed now. `links: false`
 * skips the links (their yes/no and the code scan behind the detected ones),
 * which the header's polled run state does not show.
 */
export async function workspaceStatus(envs: LocalEnvs, scope: Scope, options: { links?: boolean } = {}): Promise<LocalEnvStatus> {
  return envs.status(workspaceKey(scope), scope.label, workspaceEnvDir(scope.id), workspaceCheckouts(scope), options);
}

const inside = (root: string, file: string) => {
  const rel = path.relative(root, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

const insideAny = (envDir: string, checkouts: EnvCheckout[], file: string) => inside(envDir, file) || checkouts.some((checkout) => inside(checkout.dir, file));

// ---- RUNBOOK.md --------------------------------------------------------------------------------------------------------

/** What the first Run shows: no env.json yet, so the agent works it out and this is what the user reads meanwhile. */
export function runbookTemplate(scope: Scope): string {
  const dir = workspaceEnvDir(scope.id);
  return [
    `# ${scope.label} — runbook`,
    '',
    'Howlness has not worked out how to run this project yet.',
    '',
    'Click **Run** and a temporary agent session works it out: it writes `env.json` (the services, their start and stop commands, ports and URLs) and this runbook into the app\'s environment folder:',
    '',
    `\`${dir}\``,
    '',
    'Nothing in your folder changes except what the setup of the project itself writes.',
    '',
    'You can write what you already know here first (ports, environment variables, the usual commands); the agent reads this runbook before it starts, so it does not have to guess again.',
    '',
    '## What goes in env.json',
    '',
    '```json',
    '{',
    '  "services": [',
    '    {',
    `      "name": "${scope.label.replace(/[^\w.-]+/g, '-').toLowerCase() || 'app'}",`,
    '      "port": 3000,',
    '      "url": "http://localhost:3000",',
    '      "start": { "command": "npm start", "cwd": null },',
    '      "stop": { "command": null }',
    '    }',
    '  ]',
    '}',
    '```',
    '',
    'The app starts and stops these services itself (detached, with one log per service in the same folder); the commands are never taken from a request, only from `env.json`.',
  ].join('\n');
}

/** The runbook of the workspace environment, or the template while there is none. */
export async function readWorkspaceRunbook(scope: Scope): Promise<{ text: string; at: string; path: string; etag: string; exists: boolean }> {
  const file = path.join(workspaceEnvDir(scope.id), RUNBOOK);
  const stat = await fsp.stat(file).catch(() => null);
  if (!stat?.isFile()) {
    const text = runbookTemplate(scope);
    return { text, at: '', path: file, etag: '', exists: false };
  }
  if (stat.size > MAX_RUNBOOK) throw fail('RUNBOOK.md is too large to show', 413);
  const text = await fsp.readFile(file, 'utf8');
  return { text, at: stat.mtime.toISOString(), path: file, etag: textEtag(text), exists: true };
}

/**
 * Saves the user's runbook. `etag` is the version the editor started from:
 * when the file changed since (an agent wrote it again), nothing is written
 * and a 409 comes back, unless `force`. An empty `etag` creates the file.
 */
export async function saveWorkspaceRunbook(scope: Scope, input: { text?: unknown; etag?: unknown; force?: unknown }): Promise<{ etag: string }> {
  if (typeof input.text !== 'string') throw fail('text is required');
  if (input.text.length > MAX_RUNBOOK) throw fail('RUNBOOK.md is too large', 413);
  const dir = workspaceEnvDir(scope.id);
  const file = path.join(dir, RUNBOOK);
  const current = await fsp.readFile(file, 'utf8').catch(() => null);
  if (input.force !== true) {
    const etag = typeof input.etag === 'string' ? input.etag : '';
    if (current === null ? etag !== '' : etag !== textEtag(current)) {
      throw fail('RUNBOOK.md changed on disk since it was opened. Reload it to see the new version.', 409);
    }
  }
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(file, input.text, 'utf8');
  return { etag: textEtag(input.text) };
}

// ---- migration from runs/<scopeId>/profile.json + run.json ------------------------------------------------------------

interface LegacyProfile {
  summary?: unknown;
  prerequisites?: unknown;
  setupSteps?: unknown;
  startCommand?: unknown;
  workingDir?: unknown;
  url?: unknown;
  ports?: unknown;
  envVars?: unknown;
  notes?: unknown;
  verifiedAt?: unknown;
}

interface LegacyReport {
  pids?: unknown;
  ports?: unknown;
  url?: unknown;
  stopCommand?: unknown;
  startedAt?: unknown;
}

const readLegacy = (file: string): Record<string, unknown> | null => {
  try {
    if (fs.statSync(file).size > MAX_LEGACY) return null;
    const data: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const list = (value: unknown) => (Array.isArray(value) ? value.map((item) => str(item)).filter(Boolean) : []);
const numbers = (value: unknown): number[] => (Array.isArray(value) ? value : [])
  .map(Number)
  .filter((n) => Number.isInteger(n) && n > 0 && n < 65_536)
  .slice(0, 10);

/** The service name the profile's single app is given, made safe for a log file name. */
const serviceName = (label: string) => label.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'app';

/** The env.json a legacy profile.json/run.json becomes: one service, started the way the profile said. */
export function manifestFromLegacy(scope: Scope): Record<string, unknown> | null {
  const dir = paths.runDir(scope.id);
  const profile = readLegacy(path.join(dir, 'profile.json')) as LegacyProfile | null;
  if (!profile) return null;
  const report = (readLegacy(path.join(dir, 'run.json')) ?? {}) as LegacyReport;
  const envDir = workspaceEnvDir(scope.id);
  const checkouts = workspaceCheckouts(scope);
  const startCommand = str(profile.startCommand);
  const stopCommand = str(report.stopCommand);
  const workingDir = str(profile.workingDir);
  // A cwd outside the workspace may not run: the safety rule is the same as for a change.
  const cwd = workingDir && insideAny(envDir, checkouts, workingDir) ? workingDir : null;
  const ports = numbers(profile.ports).length ? numbers(profile.ports) : numbers(report.ports);
  const url = str(profile.url) || str(report.url);
  const service: Record<string, unknown> = {
    name: serviceName(scope.label),
    repo: scope.repo ?? null,
    url: /^https?:\/\//i.test(url) ? url : '',
  };
  if (ports[0]) service.port = ports[0];
  if (startCommand) service.start = { command: startCommand, cwd };
  if (stopCommand) service.stop = { command: stopCommand, cwd };
  return { services: [service] };
}

/** The RUNBOOK.md rendered from the legacy profile, so nothing the agent learned is lost. */
export function runbookFromLegacy(scope: Scope): string {
  const dir = paths.runDir(scope.id);
  const profile = (readLegacy(path.join(dir, 'profile.json')) ?? {}) as LegacyProfile;
  const report = (readLegacy(path.join(dir, 'run.json')) ?? {}) as LegacyReport;
  const ports = numbers(profile.ports).length ? numbers(profile.ports) : numbers(report.ports);
  const url = str(profile.url) || str(report.url);
  const workingDir = str(profile.workingDir);
  const envVars = Array.isArray(profile.envVars)
    ? profile.envVars.map((item) => (item && typeof item === 'object' ? (item as Record<string, unknown>) : {}))
      .map((item) => ({ name: str(item.name), where: str(item.where) }))
      .filter((item) => item.name)
    : [];
  const steps = list(profile.setupSteps);
  const prerequisites = list(profile.prerequisites);
  const lines = [
    `# ${scope.label} — runbook`,
    '',
    str(profile.summary) || 'How to run this project on this computer.',
    '',
  ];
  if (ports.length || url) {
    lines.push('## Where it runs', '');
    if (url) lines.push(`- URL: ${url}`);
    if (ports.length) lines.push(`- Port${ports.length === 1 ? '' : 's'}: ${ports.join(', ')}`);
    lines.push('');
  }
  if (prerequisites.length) lines.push('## Before you start', '', ...prerequisites.map((item) => `- ${item}`), '');
  if (steps.length) lines.push('## Setup (safe to repeat)', '', ...steps.map((item, index) => `${index + 1}. ${item}`), '');
  lines.push('## Start', '');
  if (str(profile.startCommand)) {
    lines.push('Run from the app: `env.json` starts this service itself.', '', '```', str(profile.startCommand), '```', '');
    if (workingDir) lines.push(`Working folder: \`${workingDir}\``, '');
  } else {
    lines.push('The old profile recorded no start command.', '');
  }
  if (envVars.length) {
    lines.push('## Environment variables', '', ...envVars.map((item) => `- \`${item.name}\`${item.where ? `: ${item.where}` : ''}`), '');
    lines.push('Only the names are kept: the values belong in the environment or a git-ignored local file.', '');
  }
  if (str(report.stopCommand)) lines.push('## Stop', '', '```', str(report.stopCommand), '```', '');
  if (str(profile.notes)) lines.push('## Notes', '', str(profile.notes), '');
  if (str(profile.verifiedAt)) lines.push('', `Last verified: ${str(profile.verifiedAt)}`);
  lines.push('', 'Migrated from the old `profile.json` and `run.json` of the discovery session; those files are no longer read.');
  return lines.join('\n');
}

/**
 * One-time migration of a workspace that ran under the old model: when
 * `runs/<scopeId>/profile.json` exists and `env/<scopeId>/env.json` does not,
 * writes the env.json and RUNBOOK.md it becomes. The old files stay untouched.
 * Returns whether it wrote anything; never throws (a broken profile just means
 * there is no environment to migrate).
 */
export function migrateWorkspaceRun(scope: Scope): boolean {
  const envDir = workspaceEnvDir(scope.id);
  if (fs.existsSync(path.join(envDir, MANIFEST))) return false;
  let manifest: Record<string, unknown> | null = null;
  try {
    manifest = manifestFromLegacy(scope);
  } catch {
    return false;
  }
  if (!manifest) return false;
  try {
    fs.mkdirSync(envDir, { recursive: true });
    fs.writeFileSync(path.join(envDir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    if (!fs.existsSync(path.join(envDir, RUNBOOK))) fs.writeFileSync(path.join(envDir, RUNBOOK), `${runbookFromLegacy(scope)}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}
