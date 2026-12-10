import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ArtifactKind, SessionArtifact } from '@howlness/protocol';
import { safeJoin } from './files.js';
import { shortId } from './paths.js';
import { nowIso } from './store.js';

/**
 * Artifacts: what a session chose to keep in front of the user (a report, a plan, a
 * spec). The agent publishes them through the `publish_artifact` tool; the rules here
 * are the ones the model cannot get wrong: lengths are clipped, a file name cannot
 * leave its folder, republishing the same thing updates it instead of piling up
 * copies, and the list has a ceiling.
 */
export const MAX_ARTIFACTS = 30;
/** Largest text the agent may hand over in one call. */
export const MAX_ARTIFACT_CHARS = 1_000_000;
/** Largest text the reader returns; a bigger file is cut and says so. */
export const MAX_ARTIFACT_READ = 600_000;
const MAX_TITLE = 120;
const MAX_SUMMARY = 240;
const MAX_FILENAME = 80;

const MARKDOWN_EXT = /\.(md|markdown|mdx)$/i;
/** Extensions a stored artifact may carry: text a reader can show. Anything else becomes `.txt`. */
const TEXT_EXT = /\.(md|markdown|mdx|txt|log|json|jsonc|yaml|yml|toml|csv|tsv|xml|html|htm|css|js|mjs|ts|tsx|jsx|py|java|kt|go|rs|sh|ps1|sql|diff|patch)$/i;
/** What Windows refuses in a file name, plus the separators. */
const BAD_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

const clip = (value: unknown, max: number): string => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Markdown renders; every other text shows as it is. */
export function artifactKind(path: string): ArtifactKind {
  return MARKDOWN_EXT.test(path) ? 'markdown' : 'text';
}

/** A normal title, one line. */
export const artifactTitle = (value: unknown): string => clip(value, MAX_TITLE);

/**
 * The file name a stored artifact is kept under. Only a name, never a path; no
 * characters Windows refuses; an extension the reader understands (`.md` when the
 * agent gave none or an odd one). The title is the fallback.
 */
export function artifactFilename(title: string, wanted?: unknown): string {
  const given = String(wanted ?? '').split(/[\\/]/).pop() ?? '';
  let name = given.replace(BAD_NAME_CHARS, '').replace(/\s+/g, '-').replace(/^\.+/, '').replace(/[. ]+$/, '');
  if (!name) {
    name = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'artifact';
  }
  if (!TEXT_EXT.test(name)) name = `${name.replace(/\.[a-z0-9]{1,8}$/i, '')}.${/\.[a-z0-9]{1,8}$/i.test(name) ? 'txt' : 'md'}`;
  if (name.length > MAX_FILENAME) {
    const cut = name.lastIndexOf('.');
    const ext = cut > 0 ? name.slice(cut) : '';
    name = `${name.slice(0, MAX_FILENAME - ext.length)}${ext}`;
  }
  if (RESERVED.test(name)) name = `_${name}`;
  return name;
}

/** A path inside the session folder, as the list keeps it: forward slashes, no leading `./`. */
export function artifactRelPath(value: unknown): string {
  return String(value ?? '').trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/{2,}/g, '/');
}

const asSource = (value: unknown): SessionArtifact['source'] | null => (value === 'stored' || value === 'file' ? value : null);

function sanitizeOne(raw: unknown): SessionArtifact | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<SessionArtifact>;
  const id = typeof value.id === 'string' ? value.id.trim() : '';
  const title = artifactTitle(value.title);
  const source = asSource(value.source);
  const path = typeof value.path === 'string' ? value.path.trim() : '';
  if (!id || !title || !source || !path) return null;
  const createdAt = typeof value.createdAt === 'string' ? value.createdAt : nowIso();
  return {
    id,
    title,
    summary: clip(value.summary, MAX_SUMMARY) || null,
    kind: artifactKind(path),
    source,
    path,
    createdAt,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : createdAt,
    revision: Number.isInteger(value.revision) && (value.revision as number) > 0 ? (value.revision as number) : 1,
  };
}

/** The list read back from the session meta file: bad entries dropped, duplicates by id removed. */
export function sanitizeArtifacts(raw: unknown): SessionArtifact[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const list: SessionArtifact[] = [];
  for (const entry of raw) {
    const artifact = sanitizeOne(entry);
    if (!artifact || seen.has(artifact.id) || list.length >= MAX_ARTIFACTS) continue;
    seen.add(artifact.id);
    list.push(artifact);
  }
  return list;
}

export interface PublishInput {
  /** Updates this artifact (as the tool result of an earlier publish named it). */
  id?: unknown;
  title?: unknown;
  summary?: unknown;
  source: 'stored' | 'file';
  /** Stored: the file name to keep the text under. File: the path in the session folder. */
  path: string;
}

export type PublishResult =
  | { ok: true; artifacts: SessionArtifact[]; artifact: SessionArtifact; created: boolean }
  | { ok: false; error: string };

const sameTitle = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * Adds an artifact, or updates the one it names. The same `id`, else the same title,
 * else (for a file) the same path means "the same artifact": it keeps its id and
 * creation time, counts a revision and moves to the top. A stored artifact keeps the
 * file name it was created with.
 */
export function publishArtifact(previous: SessionArtifact[], input: PublishInput): PublishResult {
  const title = artifactTitle(input.title);
  if (!title) return { ok: false, error: 'An artifact needs a title.' };
  const wantedId = typeof input.id === 'string' ? input.id.trim() : '';
  const existing = (wantedId ? previous.find((item) => item.id === wantedId) : undefined)
    ?? previous.find((item) => sameTitle(item.title, title))
    ?? (input.source === 'file' ? previous.find((item) => item.source === 'file' && item.path === input.path) : undefined);
  const now = nowIso();
  if (existing) {
    // A referenced file may be pointed somewhere else; a stored one keeps its file.
    const path = existing.source === 'stored' && input.source === 'stored' ? existing.path : input.path;
    const source = existing.source === 'stored' && input.source === 'stored' ? 'stored' : input.source;
    const artifact: SessionArtifact = {
      ...existing,
      title,
      summary: input.summary === undefined ? existing.summary ?? null : clip(input.summary, MAX_SUMMARY) || null,
      source,
      path,
      kind: artifactKind(path),
      updatedAt: now,
      revision: existing.revision + 1,
    };
    return { ok: true, artifacts: [...previous.filter((item) => item.id !== existing.id), artifact], artifact, created: false };
  }
  if (previous.length >= MAX_ARTIFACTS) {
    return { ok: false, error: `This session already has ${MAX_ARTIFACTS} artifacts. Update one of them (pass its id) or ask the user to dismiss some.` };
  }
  const artifact: SessionArtifact = {
    id: shortId('art'),
    title,
    summary: clip(input.summary, MAX_SUMMARY) || null,
    kind: artifactKind(input.path),
    source: input.source,
    path: input.path,
    createdAt: now,
    updatedAt: now,
    revision: 1,
  };
  return { ok: true, artifacts: [...previous, artifact], artifact, created: true };
}

/** Newest update first: the order the tab shows. */
export function sortArtifacts(list: SessionArtifact[]): SessionArtifact[] {
  return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** What the agent sees back from publishing: the artifact and its id, so it can update it later. */
export function describePublished(artifact: SessionArtifact, created: boolean, total: number): string {
  const verb = created ? 'Published' : `Updated (revision ${artifact.revision})`;
  return `${verb} artifact "${artifact.title}" (id ${artifact.id}, ${artifact.source === 'file' ? `file ${artifact.path}` : 'stored by the app'}). `
    + `The user sees it in the Artifacts tab of this session. ${total} artifact${total === 1 ? '' : 's'} in this session. `
    + 'To change it later, publish again with the same id.';
}

/** The version of a file's bytes an editor started from: a save quoting another one is refused. */
export const etagOf = (data: string | Buffer): string => crypto.createHash('sha1').update(data).digest('hex');

export interface ArtifactFileRead {
  content: string;
  truncated: boolean;
  binary: boolean;
  missing: boolean;
  /** The hash of the whole file as read; empty when there is nothing to edit. */
  etag: string;
}

const nothing = (extra: Partial<ArtifactFileRead>): ArtifactFileRead => ({ content: '', truncated: false, binary: false, missing: false, etag: '', ...extra });

/** Reads the text of an artifact's file for the reader; a missing or binary file is reported, not thrown. */
export function readArtifactFile(file: string): ArtifactFileRead {
  let buffer: Buffer;
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return nothing({ missing: true });
    buffer = fs.readFileSync(file);
  } catch {
    return nothing({ missing: true });
  }
  if (buffer.subarray(0, 4000).includes(0)) return nothing({ binary: true });
  return {
    content: buffer.subarray(0, MAX_ARTIFACT_READ).toString('utf8'),
    truncated: buffer.length > MAX_ARTIFACT_READ,
    binary: false,
    missing: false,
    etag: etagOf(buffer),
  };
}

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

/**
 * Where an artifact's file is on disk. It comes from the artifact record, never from a
 * request, and is still confined: a stored artifact inside its own folder of the
 * session's artifact store, a referenced file inside the session's working folder. A
 * record whose path points elsewhere (a hand-edited meta file) is refused, not followed.
 */
export function artifactFile(artifact: Pick<SessionArtifact, 'id' | 'source' | 'path'>, roots: { store: string; cwd: string }): string {
  const root = artifact.source === 'stored' ? path.join(roots.store, artifact.id) : roots.cwd;
  const file = safeJoin(root, artifact.path);
  if (file === path.resolve(root)) throw fail('That artifact has no file.');
  return file;
}

export interface ArtifactWrite {
  content?: unknown;
  /** The etag the editor started from. */
  etag?: unknown;
  /** Write even when the file changed since. */
  force?: boolean;
}

/**
 * Saves the user's edit of an artifact's file. The etag is the version the editor
 * started from: when the file changed since (the agent wrote it again), nothing is
 * written and a 409 comes back, unless `force`. A binary or cut-off file cannot be
 * saved from the editor (it never held the whole file), and a file keeps its CRLF
 * line endings when it had them.
 */
export function writeArtifactFile(file: string, input: ArtifactWrite): { etag: string } {
  if (typeof input.content !== 'string') throw fail('content must be a string');
  if (input.content.length > MAX_ARTIFACT_CHARS) throw fail(`That text is too long (${input.content.length} characters; the limit is ${MAX_ARTIFACT_CHARS}).`);
  const current = readArtifactFile(file);
  if (current.binary) throw fail('This file is not text, so it cannot be edited here.');
  if (current.truncated) throw fail('This file is too large to edit here.');
  if (current.missing && !input.force) throw fail('The file is no longer there. It was moved or deleted since it was opened.', 409);
  if (!input.force && !current.missing && input.etag !== current.etag) {
    throw Object.assign(fail('The file changed on disk since it was opened (the agent may have written it again).', 409), { etag: current.etag });
  }
  const normalized = input.content.replace(/\r\n/g, '\n');
  const output = current.content.includes('\r\n') ? normalized.replace(/\n/g, '\r\n') : normalized;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, output, 'utf8');
  return { etag: etagOf(Buffer.from(output, 'utf8')) };
}
