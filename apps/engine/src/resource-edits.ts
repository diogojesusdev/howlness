import fs from 'node:fs';
import path from 'node:path';
import type { ResourceEditState } from '@howlness/protocol';
import { paths } from './paths.js';
import { readJson, writeJson } from './store.js';

/**
 * What the user changed in a resource that is not theirs: a howlness builtin (edited as an override copy) or a Copilot
 * file (edited in place). Each record keeps the original, the last text howlness wrote, and the edit a "Revert to
 * original" threw away, so "Restore my edit" can bring it back until the next save.
 *
 * Keys: `file:<path>` for a file edited in place, or a caller-chosen key (`builtin-skill:<name>`, `copilot-mcp:<name>`)
 * when the caller writes the text itself.
 */
interface EditRecord {
  /** The text before the first edit. Null when the file did not exist. */
  original?: string | null;
  /** The text howlness last wrote for the user. */
  edited?: string;
  /** The user's edit, kept after a revert until they save again. */
  discarded?: string;
  /** A plugin update replaced the file; the user's edit was put back on top. */
  upstreamUpdated?: boolean;
}

type Records = Record<string, EditRecord>;

const fileName = () => path.join(paths.root(), 'resource-edits.json');

function load(): Records {
  return readJson<Records>(fileName(), {});
}

function persist(records: Records): void {
  for (const [key, record] of Object.entries(records)) {
    if (record.original === undefined && record.edited === undefined && record.discarded === undefined) delete records[key];
  }
  if (Object.keys(records).length === 0) {
    fs.rmSync(fileName(), { force: true });
    return;
  }
  writeJson(fileName(), records);
}

function update(key: string, change: (record: EditRecord) => void): EditRecord {
  const records = load();
  const record = records[key] ?? {};
  change(record);
  records[key] = record;
  persist(records);
  return record;
}

export function fileKey(file: string): string {
  const resolved = path.resolve(file);
  return `file:${process.platform === 'win32' ? resolved.toLowerCase() : resolved}`;
}

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function writeText(file: string, text: string | null): void {
  if (text === null) {
    fs.rmSync(file, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
}

/** A file an installed Copilot plugin owns: an update can replace it under the user's edit. */
export function isPluginFile(file: string): boolean {
  return /[\\/]installed-plugins[\\/]/i.test(file);
}

// ── Files edited in place ────────────────────────────────────────────────────

/** Write the user's text over a file it does not own, keeping the original the first time. */
export function writeTrackedFile(file: string, text: string): void {
  const before = readText(file);
  update(fileKey(file), (record) => {
    if (record.original === undefined) record.original = before;
    record.edited = text;
    delete record.discarded;
    delete record.upstreamUpdated;
  });
  writeText(file, text);
}

/**
 * Bring a tracked file in line with its record. A plugin update that replaced the user's edit gets the edit back on
 * top (the update becomes the new original); any other outside change is accepted as it is.
 */
function reconcile(file: string): EditRecord | undefined {
  const key = fileKey(file);
  const record = load()[key];
  if (!record || record.edited === undefined) return record;
  const current = readText(file);
  if (current === record.edited) return record;
  if (isPluginFile(file) && current !== null) {
    const updated = current !== record.original;
    writeText(file, record.edited);
    return update(key, (next) => {
      if (updated) {
        next.original = current;
        next.upstreamUpdated = true;
      }
    });
  }
  return update(key, (next) => {
    next.edited = current ?? undefined;
    if (current === null) delete next.original;
  });
}

export function fileEditState(file: string): ResourceEditState | undefined {
  const record = reconcile(file);
  if (!record) return undefined;
  const edited = record.edited !== undefined && record.edited !== record.original;
  if (!edited && record.discarded === undefined) return undefined;
  return {
    edited,
    canRestore: record.discarded !== undefined,
    ...(record.upstreamUpdated && edited ? { upstreamUpdated: true } : {}),
  };
}

/** Put the original back, keeping the user's text so it can be restored. */
export function revertTrackedFile(file: string): boolean {
  const key = fileKey(file);
  const record = load()[key];
  if (!record || record.original === undefined) return false;
  const current = readText(file);
  writeText(file, record.original);
  update(key, (next) => {
    if (current !== null && current !== record.original) next.discarded = current;
    next.edited = record.original ?? undefined;
    delete next.upstreamUpdated;
  });
  return true;
}

/** Write the edit a revert threw away back over the file. */
export function restoreTrackedFile(file: string): boolean {
  const record = load()[fileKey(file)];
  if (record?.discarded === undefined) return false;
  writeTrackedFile(file, record.discarded);
  return true;
}

// ── Overrides the caller writes itself ───────────────────────────────────────

/** The user saved their own version: any edit a revert kept is gone. */
export function overrideSaved(key: string): void {
  if (load()[key]) update(key, (record) => { delete record.discarded; });
}

/** The user reverted: keep what they had so "Restore my edit" can write it back. */
export function overrideReverted(key: string, text: string): void {
  update(key, (record) => { record.discarded = text; });
}

/** The edit a revert kept, removed from the record (the caller is about to write it back). */
export function takeDiscarded(key: string): string | undefined {
  const text = load()[key]?.discarded;
  if (text !== undefined) update(key, (record) => { delete record.discarded; });
  return text;
}

export function discardedOf(key: string): string | undefined {
  return load()[key]?.discarded;
}

/** The state of an override: edited while the override exists, restorable while a revert's text is kept. */
export function overrideState(key: string, overridden: boolean): ResourceEditState | undefined {
  const canRestore = discardedOf(key) !== undefined;
  if (!overridden && !canRestore) return undefined;
  return { edited: overridden, canRestore };
}

/** For values that have an original rather than a builtin (an installed preset, a Copilot MCP entry). */
export function rememberOriginal(key: string, text: string, replace = false): void {
  update(key, (record) => {
    if (record.original === undefined || replace) record.original = text;
  });
}

export function originalOf(key: string): string | null | undefined {
  return load()[key]?.original;
}

export function forgetEdits(key: string): void {
  const records = load();
  if (!records[key]) return;
  delete records[key];
  persist(records);
}
