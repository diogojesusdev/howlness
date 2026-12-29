import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  ArtifactInfo,
  ChangeFiles,
  ChangeSummary,
  DeltaFile,
  DeltaKind,
  DeltaSpec,
  OpenSpecDocument,
  OpenSpecSaveResult,
  OpenSpecSchemaInfo,
  SpecDetail,
  SpecSummary,
  TaskTickResult,
} from '@howlness/protocol';
import { deltaChanges, parseRequirements } from './delta.js';
import { parseReview, parseTaskItems, summarize } from './parse.js';

/**
 * The files of an OpenSpec root: changes (active and archived), their
 * artifacts, delta specs and the main specs. Ported from the legacy tool's
 * `src/artifacts.js`, keyed by the scope folder instead of a PBI worktree.
 * Every path is relative to the root, uses forward slashes and stays under
 * `openspec/`; nothing is read or written through a symlink.
 */

export const ROOT = 'openspec';
export const CHANGES_DIR = 'openspec/changes';
export const SPECS_DIR = 'openspec/specs';
const ARCHIVE = 'archive';
const TEXT_EXT = new Set(['.md', '.yaml', '.yml', '.json', '.txt']);
const EDIT_EXT = new Set(['.md', '.yaml', '.yml']);
const MAX_FILE = 1024 * 1024;
const MAX_FILES = 400;
const MAX_DEPTH = 6;
const CHANGE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ARCHIVED = /^(\d{4}-\d{2}-\d{2})-(.+)$/;

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
export const etagOf = (text: string) => crypto.createHash('sha1').update(text).digest('hex');

const abs = (root: string, rel: string) => path.join(root, ...rel.split('/'));

/** A path inside `openspec/` with forward slashes, or an error: no `..`, no drive, no `.git`. */
export function cleanArtifactPath(rel: unknown): string {
  const parts = String(rel ?? '').replace(/\\/g, '/').split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || part.toLowerCase() === '.git' || /[:*?"<>|\x00-\x1f]/.test(part))) {
    throw fail('Only files inside openspec/ can be opened');
  }
  if (parts[0] !== ROOT || parts.length < 2) throw fail('Only files inside openspec/ can be opened');
  return parts.join('/');
}

/** The absolute path of an artifact; refuses symlinks on the way so nothing outside the root is reached. */
export async function resolveArtifact(root: string, rel: unknown): Promise<{ clean: string; full: string }> {
  const clean = cleanArtifactPath(rel);
  let current = root;
  for (const part of clean.split('/')) {
    current = path.join(current, part);
    const stat = await fs.promises.lstat(current).catch(() => null);
    if (!stat) throw fail(`${clean} does not exist`, 404);
    if (stat.isSymbolicLink()) throw fail(`${clean} goes through a link, which is not opened`);
  }
  return { clean, full: current };
}

export interface ArtifactRead {
  path: string;
  text: string;
  etag: string;
  editable: boolean;
  size: number;
  modifiedAt: string;
}

export async function readArtifact(root: string, rel: unknown): Promise<ArtifactRead> {
  const { clean, full } = await resolveArtifact(root, rel);
  const stat = await fs.promises.stat(full);
  if (!stat.isFile()) throw fail(`${clean} is a folder`);
  const ext = path.extname(full).toLowerCase();
  if (!TEXT_EXT.has(ext)) throw fail(`${clean} is not a text file`);
  if (stat.size > MAX_FILE) throw fail(`${clean} is larger than 1 MB`);
  const text = await fs.promises.readFile(full, 'utf8');
  return { path: clean, text, etag: etagOf(text), editable: EDIT_EXT.has(ext), size: stat.size, modifiedAt: stat.mtime.toISOString() };
}

/**
 * Saves an edited artifact. `etag` is the version the editor started from:
 * when the file changed since (an agent or someone else wrote it), nothing is
 * written and a 409 comes back, unless `force`. The file keeps its line endings.
 */
export async function writeArtifact(root: string, rel: unknown, input: { text?: unknown; etag?: unknown; force?: boolean }): Promise<OpenSpecSaveResult> {
  if (typeof input.text !== 'string') throw fail('text is missing');
  if (Buffer.byteLength(input.text) > MAX_FILE) throw fail('The file would be larger than 1 MB');
  const current = await readArtifact(root, rel);
  if (!current.editable) throw fail(`${current.path} cannot be edited here`);
  if (!input.force && input.etag !== current.etag) {
    throw Object.assign(fail(`${current.path} changed on disk since it was opened. Reload it to see the new version.`, 409), { etag: current.etag });
  }
  const crlf = current.text.includes('\r\n');
  const normalized = input.text.replace(/\r\n/g, '\n');
  const output = crlf ? normalized.replace(/\n/g, '\r\n') : normalized;
  const { full } = await resolveArtifact(root, current.path);
  await fs.promises.writeFile(full, output, 'utf8');
  return { path: current.path, etag: etagOf(output) };
}

/** `**` matches any path, `*` any name part; everything else is literal. */
export function globToRegExp(glob: string): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i]!;
    if (char === '*' && glob[i + 1] === '*') {
      const slash = glob[i + 2] === '/';
      out += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (char === '*') {
      out += '[^/]*';
    } else if (char === '?') {
      out += '[^/]';
    } else {
      out += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${out}$`, 'i');
}

/** Files under a folder, relative to it, with their newest mtime. Dot entries and links are skipped. */
async function listFiles(dir: string): Promise<{ files: string[]; modifiedAt: number }> {
  const files: string[] = [];
  let newest = 0;
  const walk = async (current: string, rel: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= MAX_FILES) return;
      if (entry.name.startsWith('.')) continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH) await walk(full, childRel, depth + 1);
      } else if (entry.isFile()) {
        files.push(childRel);
        const stat = await fs.promises.stat(full).catch(() => null);
        if (stat && stat.mtimeMs > newest) newest = stat.mtimeMs;
      }
    }
  };
  await walk(dir, '', 0);
  return { files: files.sort((a, b) => a.localeCompare(b)), modifiedAt: newest };
}

interface ChangeEntry {
  id: string;
  name: string;
  rel: string;
  archived: boolean;
  archivedOn: string | null;
}

/**
 * Where a change folder is: an active `changes/<id>`, an archived `changes/archive/<date>-<id>`, or an archived change
 * named without its date (`harden-auth`, the name sessions and routes carry). When a name was archived more than once,
 * the newest archive folder wins.
 */
export function findChange(root: string, id: unknown): ChangeEntry | null {
  const value = String(id ?? '');
  if (!CHANGE_ID.test(value) || value === ARCHIVE) return null;
  const active = `${CHANGES_DIR}/${value}`;
  if (isDir(abs(root, active))) return { id: value, name: value, rel: active, archived: false, archivedOn: null };
  const archived = `${CHANGES_DIR}/${ARCHIVE}/${value}`;
  if (isDir(abs(root, archived))) {
    const match = ARCHIVED.exec(value);
    return { id: value, name: match?.[2] ?? value, rel: archived, archived: true, archivedOn: match?.[1] ?? null };
  }
  const byName = changeEntries(root, true).filter((entry) => entry.name === value).sort((a, b) => b.id.localeCompare(a.id))[0];
  return byName ?? null;
}

function isDir(full: string): boolean {
  try {
    const stat = fs.lstatSync(full);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

function changeEntries(root: string, archived: boolean): ChangeEntry[] {
  const rel = archived ? `${CHANGES_DIR}/${ARCHIVE}` : CHANGES_DIR;
  let names: string[];
  try {
    names = fs.readdirSync(abs(root, rel), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && CHANGE_ID.test(entry.name) && (archived || entry.name !== ARCHIVE))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
  return names.map((id) => {
    const match = archived ? ARCHIVED.exec(id) : null;
    return { id, name: match?.[2] ?? id, rel: `${rel}/${id}`, archived, archivedOn: match?.[1] ?? null };
  });
}

/** The folder names of the active changes and of the archived ones (without their date), from two readdirs. */
export function changeNames(root: string): { active: string[]; archived: string[] } {
  return { active: changeEntries(root, false).map((entry) => entry.name), archived: changeEntries(root, true).map((entry) => entry.name) };
}

/** Active changes in `openspec/changes/` (the archive folder excluded). Cheap: one readdir. */
export function countActiveChanges(root: string): number {
  return changeEntries(root, false).length;
}

async function readText(root: string, rel: string): Promise<string | null> {
  try {
    return (await readArtifact(root, rel)).text;
  } catch {
    return null;
  }
}

/** The first `#` heading of proposal.md, without a leading `<change>:` prefix. */
export function titleOf(proposal: string | null, name: string): string {
  const heading = /^#\s+(.+?)\s*#*\s*$/m.exec(proposal ?? '')?.[1]?.trim();
  if (!heading) return name;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stripped = heading.replace(new RegExp(`^(?:change\\s*:?\\s*)?${escaped}\\s*[:—–-]\\s*`, 'i'), '').trim();
  return stripped || heading;
}

interface Inspected {
  summary: ChangeSummary;
  files: string[];
  artifacts: ArtifactInfo[];
}

async function inspectChange(root: string, schema: OpenSpecSchemaInfo, entry: ChangeEntry): Promise<Inspected> {
  const { files, modifiedAt } = await listFiles(abs(root, entry.rel));
  const artifacts: ArtifactInfo[] = schema.artifacts.map((artifact) => {
    const pattern = globToRegExp(artifact.generates);
    const paths = files.filter((file) => pattern.test(file)).map((file) => `${entry.rel}/${file}`);
    return { id: artifact.id, generates: artifact.generates, present: paths.length > 0, paths };
  });
  const byId = (id: string) => artifacts.find((artifact) => artifact.id === id);
  const tasksPath = byId('tasks')?.paths[0] ?? (files.includes('tasks.md') ? `${entry.rel}/tasks.md` : null);
  const tasksText = tasksPath ? await readText(root, tasksPath) : null;
  const taskItems = tasksText === null ? null : parseTaskItems(tasksText);
  const reviewPath = byId('review')?.paths[0] ?? null;
  const review = reviewPath ? parseReview(await readText(root, reviewPath)) : null;
  const present = artifacts.filter((artifact) => artifact.present).map((artifact) => artifact.id);
  if (tasksPath && !present.includes('tasks')) present.push('tasks');
  const stage = summarize({
    archived: entry.archived,
    present,
    tasks: taskItems ? { done: taskItems.done, total: taskItems.total } : null,
    review,
    artifacts: schema.artifacts.map((artifact) => artifact.id),
  });
  for (const artifact of artifacts) {
    if (artifact.id === 'tasks' && taskItems?.total) {
      artifact.done = taskItems.done;
      artifact.total = taskItems.total;
    }
  }
  const proposalPath = byId('proposal')?.paths[0] ?? (files.includes('proposal.md') ? `${entry.rel}/proposal.md` : null);
  const tasks = taskItems?.total ? { done: taskItems.done, total: taskItems.total } : null;
  return {
    files,
    artifacts,
    summary: {
      id: entry.id,
      name: entry.name,
      title: titleOf(proposalPath ? await readText(root, proposalPath) : null, entry.name),
      archived: entry.archived,
      archivedOn: entry.archivedOn,
      path: entry.rel,
      step: stage.step,
      stepIndex: stage.stepIndex,
      label: stage.label,
      tasks,
      review: stage.review ?? (entry.archived && review ? review : null),
      modifiedAt: modifiedAt ? new Date(modifiedAt).toISOString() : null,
      createdAt: await createdAt(root, entry.rel),
    },
  };
}

/**
 * When a change was made: the day its `.openspec.yaml` says, with the folder's own time when that is the same day (a clone or
 * a branch switch writes the folder anew, so its time alone is not enough).
 */
async function createdAt(root: string, rel: string): Promise<string | undefined> {
  const dir = path.join(root, ...rel.split('/'));
  const stat = await fs.promises.stat(dir).catch(() => null);
  const made = stat ? new Date(stat.birthtimeMs || stat.mtimeMs).toISOString() : undefined;
  const day = /^created:\s*['"]?(\d{4}-\d{2}-\d{2})/m.exec(await fs.promises.readFile(path.join(dir, '.openspec.yaml'), 'utf8').catch(() => ''))?.[1];
  return !day || made?.startsWith(day) ? made : `${day}T00:00:00.000Z`;
}

/** Newest change first, by when it was made: an order that work on a change never moves. */
export const newestFirst = (a: ChangeSummary, b: ChangeSummary): number => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || a.id.localeCompare(b.id);

/** Active changes (newest first) and archived ones (newest archive first). */
export async function listChanges(root: string, schema: OpenSpecSchemaInfo, keep: (name: string) => boolean = () => true): Promise<{ changes: ChangeSummary[]; archived: ChangeSummary[] }> {
  const active = await Promise.all(changeEntries(root, false).filter((entry) => keep(entry.name)).map((entry) => inspectChange(root, schema, entry)));
  const archived = await Promise.all(changeEntries(root, true).filter((entry) => keep(entry.name)).map((entry) => inspectChange(root, schema, entry)));
  return {
    changes: active.map((item) => item.summary).sort(newestFirst),
    archived: archived.map((item) => item.summary).sort((a, b) => b.id.localeCompare(a.id)),
  };
}

/** A delta spec of a change: `specs/<capability>/spec.md` inside the change folder. */
const deltaCapability = (changeRel: string, rel: string): string | null => {
  if (!rel.startsWith(`${changeRel}/specs/`)) return null;
  return /^([^/]+)\/spec\.md$/i.exec(rel.slice(changeRel.length + '/specs/'.length))?.[1] ?? null;
};

export async function changeDetail(root: string, schema: OpenSpecSchemaInfo, id: unknown): Promise<ChangeFiles> {
  const entry = findChange(root, id);
  if (!entry) throw fail(`No change named ${String(id)}`, 404);
  const { summary, files, artifacts } = await inspectChange(root, schema, entry);
  const rank = (rel: string) => {
    const index = artifacts.findIndex((artifact) => artifact.paths.includes(rel));
    return index < 0 ? artifacts.length : index;
  };
  const documents: OpenSpecDocument[] = [];
  const deltas: DeltaFile[] = [];
  for (const file of files) {
    const rel = `${entry.rel}/${file}`;
    if (!TEXT_EXT.has(path.extname(file).toLowerCase())) continue;
    const read = await readArtifact(root, rel).catch(() => null);
    if (!read) continue;
    documents.push({ path: read.path, name: file, text: read.text, etag: read.etag, editable: read.editable });
    const capability = deltaCapability(entry.rel, rel);
    if (capability) {
      const main = await readText(root, `${SPECS_DIR}/${capability}/spec.md`);
      const counts: Record<DeltaKind, number> = { added: 0, modified: 0, removed: 0, renamed: 0 };
      for (const change of deltaChanges(read.text, main).changes) counts[change.kind] += 1;
      deltas.push({ path: rel, capability, hasMain: main !== null, counts });
    }
  }
  documents.sort((a, b) => rank(a.path) - rank(b.path) || a.name.localeCompare(b.name));
  const tasksPath = artifacts.find((artifact) => artifact.id === 'tasks')?.paths[0] ?? (files.includes('tasks.md') ? `${entry.rel}/tasks.md` : null);
  const tasksDoc = tasksPath ? documents.find((doc) => doc.path === tasksPath) : null;
  return {
    ...summary,
    artifacts,
    documents,
    taskList: tasksDoc ? { path: tasksDoc.path, ...parseTaskItems(tasksDoc.text) } : null,
    deltas,
  };
}

/**
 * Ticks or unticks one checkbox of a change's tasks.md. `etag` is the version
 * the checklist was rendered from: a file that changed since gives a 409, so
 * a tick never lands on a line an agent just moved.
 */
export async function tickTask(
  root: string,
  schema: OpenSpecSchemaInfo,
  changeId: unknown,
  line: unknown,
  input: { done?: unknown; etag?: unknown },
): Promise<TaskTickResult> {
  const entry = findChange(root, changeId);
  if (!entry) throw fail(`No change named ${String(changeId)}`, 404);
  if (entry.archived) throw fail('An archived change cannot be edited');
  if (typeof input.done !== 'boolean') throw fail('done must be true or false');
  const number = Number(line);
  if (!Number.isInteger(number) || number < 1) throw fail('Invalid line number');
  const generates = schema.artifacts.find((artifact) => artifact.id === 'tasks')?.generates ?? 'tasks.md';
  const rel = generates.includes('*') ? `${entry.rel}/tasks.md` : `${entry.rel}/${generates}`;
  const current = await readArtifact(root, rel);
  if (input.etag !== current.etag) {
    throw Object.assign(fail(`${current.path} changed on disk since it was opened. Reload it to see the new version.`, 409), { etag: current.etag });
  }
  const eol = current.text.includes('\r\n') ? '\r\n' : '\n';
  const lines = current.text.split(/\r?\n/);
  const target = lines[number - 1];
  const match = target === undefined ? null : /^(\s*[-*]\s+\[)([ xX])(\].*)$/.exec(target);
  if (!match) throw fail(`Line ${number} of ${current.path} is not a task`);
  lines[number - 1] = `${match[1]}${input.done ? 'x' : ' '}${match[3]}`;
  const text = lines.join(eol);
  const { full } = await resolveArtifact(root, current.path);
  await fs.promises.writeFile(full, text, 'utf8');
  return { path: current.path, etag: etagOf(text), taskList: { path: current.path, ...parseTaskItems(text) } };
}

/** A change id from a description: lowercase kebab words, at most 48 characters. */
export function changeIdFrom(description: string): string {
  const words = description.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter(Boolean);
  let id = '';
  for (const word of words) {
    const next = id ? `${id}-${word}` : word;
    if (next.length > 48) break;
    id = next;
  }
  return id || 'change';
}

/**
 * Creates `openspec/changes/<id>/` with the `.openspec.yaml` the CLI's
 * `openspec new change` writes, so a new change is listed before its Propose
 * session has written anything. Refuses an id that exists (active or archived).
 */
export async function createChangeFolder(root: string, id: unknown, schemaName: string | null): Promise<string> {
  const value = String(id ?? '').trim();
  if (!CHANGE_ID.test(value) || value === ARCHIVE || value.length > 64) {
    throw fail('A change id uses letters, digits, dots, dashes and underscores (at most 64)');
  }
  const exists = isDir(abs(root, `${CHANGES_DIR}/${value}`))
    || changeEntries(root, true).some((entry) => entry.name === value);
  if (exists) throw fail(`A change named ${value} already exists`, 409);
  const dir = abs(root, `${CHANGES_DIR}/${value}`);
  await fs.promises.mkdir(dir, { recursive: true });
  const created = new Date().toISOString().slice(0, 10);
  await fs.promises.writeFile(path.join(dir, '.openspec.yaml'), `${schemaName ? `schema: ${schemaName}\n` : ''}created: ${created}\n`, 'utf8');
  return value;
}

/** Removes a change folder that holds nothing but the `.openspec.yaml` createChangeFolder wrote. */
export async function removeEmptyChange(root: string, id: string): Promise<void> {
  const entry = findChange(root, id);
  if (!entry || entry.archived) return;
  const dir = abs(root, entry.rel);
  const names = await fs.promises.readdir(dir).catch(() => null);
  if (!names || names.some((name) => name !== '.openspec.yaml')) return;
  await fs.promises.rm(dir, { recursive: true, force: true });
}

/** What one delta spec of a change does to its capability's main spec, requirement by requirement. */
export async function readDelta(root: string, changeId: unknown, rel: unknown): Promise<DeltaSpec> {
  const entry = findChange(root, changeId);
  if (!entry) throw fail(`No change named ${String(changeId)}`, 404);
  const delta = await readArtifact(root, rel);
  const capability = deltaCapability(entry.rel, delta.path);
  if (!capability) throw fail(`${delta.path} is not a delta spec of ${entry.id}`);
  const mainPath = `${SPECS_DIR}/${capability}/spec.md`;
  const main = await readText(root, mainPath);
  return { path: delta.path, capability, mainPath, hasMain: main !== null, etag: delta.etag, ...deltaChanges(delta.text, main) };
}

const CAPABILITY = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The capabilities in `openspec/specs/`, each with its requirement count. */
export async function listSpecs(root: string): Promise<SpecSummary[]> {
  let names: string[];
  try {
    names = (await fs.promises.readdir(abs(root, SPECS_DIR), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && CAPABILITY.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
  const specs: SpecSummary[] = [];
  for (const id of names) {
    const rel = `${SPECS_DIR}/${id}/spec.md`;
    const text = await readText(root, rel);
    if (text === null) continue;
    specs.push({ id, path: rel, requirements: parseRequirements(text).length });
  }
  return specs;
}

export async function readSpec(root: string, capability: unknown): Promise<SpecDetail> {
  const id = String(capability ?? '');
  if (!CAPABILITY.test(id)) throw fail('Invalid capability name');
  const read = await readArtifact(root, `${SPECS_DIR}/${id}/spec.md`);
  const items = parseRequirements(read.text).map((req) => ({ name: req.name, text: req.text }));
  return { id, path: read.path, requirements: items.length, text: read.text, etag: read.etag, items };
}
