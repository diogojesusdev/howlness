import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ArtifactContent, ArtifactEditor, ArtifactKind, DeletedArtifact, RepoArtifact, RepoArtifactList } from '@howlness/protocol';
import { MAX_ARTIFACT_CHARS, MAX_ARTIFACT_READ, artifactTitle, etagOf } from './artifacts.js';
import { paths, shortId } from './paths.js';
import { nowIso, readJson, writeJson } from './store.js';

/**
 * Repo artifacts: one collection per repo or folder of what sessions chose to keep in front of the user (a design,
 * a mockup, an HTML prototype, a report). Kept in the app data folder, never in the repo, and shared by every
 * session and worktree of the scope. There are no versions: a record knows who wrote it last, and a write quoting
 * an older etag is refused so nobody silently overwrites someone else's change.
 */
export const MAX_REPO_ARTIFACTS = 200;
/** Largest file one artifact may hold. */
export const MAX_ARTIFACT_BYTES = 25 * 1024 * 1024;
/** Deleted ids remembered so an old link can say "deleted". */
const MAX_DELETED = 200;
const MAX_SUMMARY = 240;
const MAX_FILENAME = 80;
const SAFE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const BAD_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

const MIME: Record<string, string> = {
  md: 'text/markdown', markdown: 'text/markdown', mdx: 'text/markdown',
  html: 'text/html', htm: 'text/html',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon',
  txt: 'text/plain', log: 'text/plain', json: 'application/json', jsonc: 'application/json', yaml: 'text/yaml', yml: 'text/yaml',
  toml: 'text/plain', csv: 'text/csv', tsv: 'text/tab-separated-values', xml: 'application/xml', css: 'text/css',
  js: 'text/javascript', mjs: 'text/javascript', ts: 'text/plain', tsx: 'text/plain', jsx: 'text/plain', py: 'text/plain',
  java: 'text/plain', kt: 'text/plain', go: 'text/plain', rs: 'text/plain', sh: 'text/plain', ps1: 'text/plain',
  sql: 'text/plain', diff: 'text/plain', patch: 'text/plain', mermaid: 'text/plain', mmd: 'text/plain',
  pdf: 'application/pdf', zip: 'application/zip',
};
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico']);
const MARKDOWN_EXT = new Set(['md', 'markdown', 'mdx']);
const HTML_EXT = new Set(['html', 'htm']);

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const clip = (value: unknown, max: number): string => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const extOf = (name: string): string => /\.([a-z0-9]{1,10})$/i.exec(name)?.[1]?.toLowerCase() ?? '';

/** How the tab shows a file with this name. */
export function kindOf(filename: string): ArtifactKind {
  const ext = extOf(filename);
  if (MARKDOWN_EXT.has(ext)) return 'markdown';
  if (HTML_EXT.has(ext)) return 'html';
  if (IMAGE_EXT.has(ext)) return 'image';
  if (ext && MIME[ext]) return 'text';
  return 'file';
}

export const mimeOf = (filename: string): string => MIME[extOf(filename)] ?? 'application/octet-stream';

/** Text kinds can be read, quoted and edited in the app. */
export const isTextKind = (kind: ArtifactKind): boolean => kind === 'markdown' || kind === 'text' || kind === 'html';

/**
 * The name a stored file is kept under: only a name, never a path, nothing Windows refuses. Without one, the title
 * (with `fallbackExt`) is used.
 */
export function storedFilename(title: string, wanted: unknown, fallbackExt = 'md'): string {
  const given = String(wanted ?? '').split(/[\\/]/).pop() ?? '';
  let name = given.replace(BAD_NAME_CHARS, '').replace(/\s+/g, '-').replace(/^\.+/, '').replace(/[. ]+$/, '');
  if (!name) name = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'artifact';
  if (!extOf(name)) name = `${name}.${fallbackExt}`;
  if (name.length > MAX_FILENAME) {
    const cut = name.lastIndexOf('.');
    const ext = cut > 0 ? name.slice(cut) : '';
    name = `${name.slice(0, MAX_FILENAME - ext.length)}${ext}`;
  }
  if (RESERVED.test(name)) name = `_${name}`;
  return name;
}

type StoredArtifact = Omit<RepoArtifact, 'scopeId' | 'orphan'>;
interface IndexFile {
  artifacts: StoredArtifact[];
  deleted: DeletedArtifact[];
}

/** Who is writing: the user from the tab, or an agent session. */
export interface ArtifactActor {
  by: 'user' | 'ai';
  sessionId?: string | null;
  sessionTitle?: string | null;
}

export interface PublishArtifactInput {
  /** Update this artifact. */
  id?: unknown;
  title?: unknown;
  summary?: unknown;
  filename?: unknown;
  /** The text to store. */
  content?: unknown;
  /** Or: a file on disk to copy in (an image, an HTML page). */
  sourceFile?: string | null;
  /** The version the writer read; needed to change what someone else wrote last. */
  etag?: unknown;
  /** Open the artifact in the right-side panel right away (default true for AI-published HTML canvases). */
  open?: boolean;
}

export interface ArtifactStoreOptions {
  /** Told after every change, to push the list (and an optional artifact id to open in the side panel) to the UI. */
  onChange?: (scopeId: string, list: RepoArtifactList, openArtifactId?: string | null) => void;
  /** Whether a session still exists (for the orphan mark). */
  sessionExists?: (sessionId: string) => boolean;
}

function sanitizeEditor(raw: unknown, fallbackAt: string): ArtifactEditor {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<ArtifactEditor>;
  return {
    by: value.by === 'user' ? 'user' : 'ai',
    sessionId: typeof value.sessionId === 'string' ? value.sessionId : null,
    sessionTitle: typeof value.sessionTitle === 'string' ? value.sessionTitle : null,
    at: typeof value.at === 'string' ? value.at : fallbackAt,
  };
}

function sanitizeIndex(raw: unknown): IndexFile {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<IndexFile>;
  const seen = new Set<string>();
  const artifacts: StoredArtifact[] = [];
  for (const entry of Array.isArray(value.artifacts) ? value.artifacts : []) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Partial<StoredArtifact>;
    const id = typeof item.id === 'string' ? item.id : '';
    const filename = typeof item.filename === 'string' ? item.filename : '';
    const title = artifactTitle(item.title);
    if (!SAFE_ID.test(id) || !filename || filename !== storedFilename(title, filename) || !title || seen.has(id)) continue;
    seen.add(id);
    const createdAt = typeof item.createdAt === 'string' ? item.createdAt : nowIso();
    const updatedAt = typeof item.updatedAt === 'string' ? item.updatedAt : createdAt;
    artifacts.push({
      id,
      title,
      summary: clip(item.summary, MAX_SUMMARY) || null,
      kind: kindOf(filename),
      filename,
      mime: mimeOf(filename),
      size: typeof item.size === 'number' ? item.size : 0,
      createdAt,
      updatedAt,
      sessionId: typeof item.sessionId === 'string' ? item.sessionId : null,
      sessionTitle: typeof item.sessionTitle === 'string' ? item.sessionTitle : null,
      lastEditor: sanitizeEditor(item.lastEditor, updatedAt),
      etag: typeof item.etag === 'string' ? item.etag : '',
    });
  }
  const deleted = (Array.isArray(value.deleted) ? value.deleted : [])
    .filter((item): item is DeletedArtifact => !!item && typeof item.id === 'string' && typeof item.title === 'string')
    .slice(-MAX_DELETED);
  return { artifacts, deleted };
}

/** Who wrote it last, in words, for an agent. */
export function describeEditor(editor: ArtifactEditor): string {
  const who = editor.by === 'user' ? 'the user' : `session ${editor.sessionTitle ? `"${editor.sessionTitle}" ` : ''}(${editor.sessionId ?? 'unknown'})`;
  return `${who} at ${editor.at}`;
}

export class RepoArtifactStore {
  #cache = new Map<string, IndexFile>();
  #options: ArtifactStoreOptions;
  /** Signs preview URLs; new each launch, so an old URL stops working. */
  #secret = crypto.randomBytes(32);

  constructor(options: ArtifactStoreOptions = {}) {
    this.#options = options;
  }

  #dir(scopeId: string): string {
    if (!SAFE_ID.test(String(scopeId ?? ''))) throw fail('Invalid scope id');
    return paths.repoArtifacts(scopeId);
  }

  #index(scopeId: string): IndexFile {
    const cached = this.#cache.get(scopeId);
    if (cached) return cached;
    const index = sanitizeIndex(readJson<unknown>(path.join(this.#dir(scopeId), 'index.json'), {}));
    this.#cache.set(scopeId, index);
    return index;
  }

  #save(scopeId: string, index: IndexFile, openArtifactId: string | null = null): void {
    this.#cache.set(scopeId, index);
    writeJson(path.join(this.#dir(scopeId), 'index.json'), index);
    this.#options.onChange?.(scopeId, this.list(scopeId), openArtifactId);
  }

  #file(scopeId: string, artifact: Pick<StoredArtifact, 'id' | 'filename'>): string {
    return path.join(this.#dir(scopeId), artifact.id, artifact.filename);
  }

  #view(scopeId: string, item: StoredArtifact): RepoArtifact {
    const orphan = !!item.sessionId && !!this.#options.sessionExists && !this.#options.sessionExists(item.sessionId);
    return { ...item, scopeId, ...(orphan ? { orphan: true } : {}) };
  }

  /** Newest update first. */
  list(scopeId: string): RepoArtifactList {
    const index = this.#index(scopeId);
    const artifacts = [...index.artifacts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((item) => this.#view(scopeId, item));
    return { artifacts, deleted: [...index.deleted] };
  }

  /** Pushes the list again (a session was removed, so some artifacts became orphans). */
  announce(scopeId: string): void {
    try {
      this.#options.onChange?.(scopeId, this.list(scopeId));
    } catch {
      // An invalid scope id has no collection.
    }
  }

  /** The artifact, or a 404 that says when it was deleted. */
  get(scopeId: string, id: string): RepoArtifact {
    const index = this.#index(scopeId);
    const item = index.artifacts.find((entry) => entry.id === id);
    if (item) return this.#view(scopeId, item);
    const gone = index.deleted.find((entry) => entry.id === id);
    throw fail(gone ? `The artifact "${gone.title}" was deleted on ${gone.deletedAt}.` : `There is no artifact ${id} in this repo or folder.`, gone ? 410 : 404);
  }

  /**
   * Adds an artifact, or updates the one named by `id` (or, without an id, the one with the same title the same
   * session published). Changing what someone else wrote last needs the etag the writer read; a stale one is refused.
   */
  publish(scopeId: string, input: PublishArtifactInput, actor: ArtifactActor): { artifact: RepoArtifact; created: boolean } {
    const title = artifactTitle(input.title);
    const index = this.#index(scopeId);
    const wantedId = typeof input.id === 'string' ? input.id.trim() : '';
    let existing: StoredArtifact | undefined;
    if (wantedId) {
      existing = index.artifacts.find((item) => item.id === wantedId);
      if (!existing) this.get(scopeId, wantedId);
    } else {
      if (!title) throw fail('An artifact needs a title.');
      existing = index.artifacts.find((item) => item.sessionId === (actor.sessionId ?? null) && item.title.toLowerCase() === title.toLowerCase());
    }

    const hasContent = typeof input.content === 'string';
    const hasFile = typeof input.sourceFile === 'string' && input.sourceFile.length > 0;
    if (hasContent === hasFile) throw fail(hasContent ? 'Give either content or a file, not both.' : 'Give the text in content, or a file to copy in.');
    let bytes: Buffer;
    let given = input.filename;
    if (hasFile) {
      const source = String(input.sourceFile);
      let stat: fs.Stats;
      try {
        stat = fs.statSync(source);
      } catch {
        throw fail(`There is no file at ${source}.`);
      }
      if (!stat.isFile()) throw fail(`${source} is not a file.`);
      if (stat.size > MAX_ARTIFACT_BYTES) throw fail(`That file is too large for an artifact (${stat.size} bytes; the limit is ${MAX_ARTIFACT_BYTES}).`);
      bytes = fs.readFileSync(source);
      if (!given) given = path.basename(source);
    } else {
      const text = String(input.content);
      if (text.length > MAX_ARTIFACT_CHARS) throw fail(`That text is too long for an artifact (${text.length} characters; the limit is ${MAX_ARTIFACT_CHARS}). Write it to a file and publish the file.`);
      bytes = Buffer.from(text, 'utf8');
    }

    const now = nowIso();
    const editor: ArtifactEditor = { by: actor.by, sessionId: actor.sessionId ?? null, sessionTitle: actor.sessionTitle ?? null, at: now };
    if (existing) {
      const ownLast = existing.lastEditor.by === actor.by && (existing.lastEditor.sessionId ?? null) === (actor.sessionId ?? null);
      const etag = typeof input.etag === 'string' ? input.etag.trim() : '';
      if ((etag && etag !== existing.etag) || (!etag && !ownLast)) {
        throw Object.assign(fail(
          `"${existing.title}" (${existing.id}) was last changed by ${describeEditor(existing.lastEditor)}; its etag is now ${existing.etag}. `
          + 'Read it first, then publish again with that etag so their change is not lost.',
          409,
        ), { etag: existing.etag });
      }
      // The file keeps its name unless the writer gives a new one (an HTML mockup becoming a PNG, say).
      const filename = given ? storedFilename(title || existing.title, given, extOf(existing.filename) || 'md') : existing.filename;
      const next: StoredArtifact = {
        ...existing,
        title: title || existing.title,
        summary: input.summary === undefined ? existing.summary ?? null : clip(input.summary, MAX_SUMMARY) || null,
        filename,
        kind: kindOf(filename),
        mime: mimeOf(filename),
        size: bytes.length,
        updatedAt: now,
        lastEditor: editor,
        etag: etagOf(bytes),
      };
      this.#writeBytes(scopeId, next, bytes, existing.filename !== filename ? existing.filename : null);
      const shouldOpen = typeof input.open === 'boolean' ? input.open : (actor.by === 'ai' && next.kind === 'html');
      this.#save(scopeId, { ...index, artifacts: index.artifacts.map((item) => (item.id === existing!.id ? next : item)) }, shouldOpen ? next.id : null);
      return { artifact: this.#view(scopeId, next), created: false };
    }

    if (!title) throw fail('An artifact needs a title.');
    if (index.artifacts.length >= MAX_REPO_ARTIFACTS) {
      throw fail(`This repo already has ${MAX_REPO_ARTIFACTS} artifacts. Update one (pass its id) or ask the user to delete some.`);
    }
    const filename = storedFilename(title, given, 'md');
    const artifact: StoredArtifact = {
      id: shortId('art'),
      title,
      summary: clip(input.summary, MAX_SUMMARY) || null,
      kind: kindOf(filename),
      filename,
      mime: mimeOf(filename),
      size: bytes.length,
      createdAt: now,
      updatedAt: now,
      sessionId: actor.sessionId ?? null,
      sessionTitle: actor.sessionTitle ?? null,
      lastEditor: editor,
      etag: etagOf(bytes),
    };
    this.#writeBytes(scopeId, artifact, bytes, null);
    const shouldOpen = typeof input.open === 'boolean' ? input.open : (actor.by === 'ai' && artifact.kind === 'html');
    this.#save(scopeId, { ...index, artifacts: [...index.artifacts, artifact] }, shouldOpen ? artifact.id : null);
    return { artifact: this.#view(scopeId, artifact), created: true };
  }

  /** Triggers opening an existing artifact in the session's right-side panel. */
  openInPanel(scopeId: string, id: string): RepoArtifact {
    const artifact = this.get(scopeId, id);
    this.#options.onChange?.(scopeId, this.list(scopeId), artifact.id);
    return artifact;
  }

  #writeBytes(scopeId: string, artifact: StoredArtifact, bytes: Buffer, oldName: string | null): void {
    const file = this.#file(scopeId, artifact);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, bytes);
    fs.renameSync(temp, file);
    if (oldName) fs.rmSync(this.#file(scopeId, { id: artifact.id, filename: oldName }), { force: true });
  }

  /** The artifact with its text (text kinds) and a signed preview URL. */
  read(scopeId: string, id: string): ArtifactContent {
    const artifact = this.get(scopeId, id);
    const previewUrl = this.previewPath(artifact);
    const file = this.#file(scopeId, artifact);
    let buffer: Buffer;
    try {
      buffer = fs.readFileSync(file);
    } catch {
      return { artifact, content: '', truncated: false, binary: !isTextKind(artifact.kind), missing: true, etag: '' };
    }
    if (!isTextKind(artifact.kind) || buffer.subarray(0, 4000).includes(0)) {
      return { artifact, content: '', truncated: false, binary: true, etag: etagOf(buffer), previewUrl };
    }
    return {
      artifact,
      content: buffer.subarray(0, MAX_ARTIFACT_READ).toString('utf8'),
      truncated: buffer.length > MAX_ARTIFACT_READ,
      binary: false,
      etag: etagOf(buffer),
      previewUrl,
    };
  }

  /** The stored bytes, for the preview and download routes. */
  bytes(scopeId: string, id: string): { artifact: RepoArtifact; data: Buffer } {
    const artifact = this.get(scopeId, id);
    try {
      return { artifact, data: fs.readFileSync(this.#file(scopeId, artifact)) };
    } catch {
      throw fail(`The file of "${artifact.title}" is missing from the app data folder.`, 404);
    }
  }

  /** The user's edit of a text artifact. A stale etag is refused (409) unless `force`. */
  write(scopeId: string, id: string, input: { content?: unknown; etag?: unknown; force?: boolean }, actor: ArtifactActor): ArtifactContent {
    const artifact = this.get(scopeId, id);
    if (!isTextKind(artifact.kind)) throw fail('Only text artifacts can be edited here.');
    if (typeof input.content !== 'string') throw fail('content must be a string');
    const current = this.read(scopeId, id);
    if (current.truncated) throw fail('This artifact is too large to edit here.');
    const output = current.content.includes('\r\n') ? input.content.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n') : input.content;
    this.publish(scopeId, { id, content: output, etag: input.force ? artifact.etag : input.etag }, actor);
    return this.read(scopeId, id);
  }

  /** Deletes an artifact and its file; old links then say it was deleted. */
  remove(scopeId: string, id: string): RepoArtifactList {
    const index = this.#index(scopeId);
    if (!index.artifacts.some((entry) => entry.id === id)) {
      this.get(scopeId, id);
      return this.list(scopeId);
    }
    return this.removeMany(scopeId, [id]);
  }

  /**
   * Deletes several artifacts in one step: one index write and one `artifacts` event, so the list never shows a
   * half-deleted state. An id that is not (or no longer) there is skipped, so a repeated request is harmless.
   */
  removeMany(scopeId: string, ids: readonly string[]): RepoArtifactList {
    const index = this.#index(scopeId);
    const wanted = new Set(ids);
    const gone = index.artifacts.filter((entry) => wanted.has(entry.id));
    if (gone.length === 0) return this.list(scopeId);
    for (const item of gone) fs.rmSync(path.join(this.#dir(scopeId), item.id), { recursive: true, force: true });
    const at = nowIso();
    const deleted = [
      ...index.deleted.filter((entry) => !wanted.has(entry.id)),
      ...gone.map((item) => ({ id: item.id, title: item.title, deletedAt: at })),
    ].slice(-MAX_DELETED);
    this.#save(scopeId, { artifacts: index.artifacts.filter((entry) => !wanted.has(entry.id)), deleted });
    return this.list(scopeId);
  }

  /** The scope was removed from the app: its collection goes with it. */
  removeScope(scopeId: string): void {
    this.#cache.delete(scopeId);
    try {
      fs.rmSync(this.#dir(scopeId), { recursive: true, force: true });
    } catch {
      // An invalid id has nothing on disk.
    }
  }

  #sign(scopeId: string, id: string, etag: string): string {
    return crypto.createHmac('sha256', this.#secret).update(`${scopeId}/${id}/${etag}`).digest('base64url').slice(0, 32);
  }

  /** A read-only URL of this version's bytes that needs no app token (for `<img>` and the sandboxed iframe). */
  previewPath(artifact: Pick<RepoArtifact, 'scopeId' | 'id' | 'etag' | 'filename'>): string {
    return `/preview/artifacts/${artifact.scopeId}/${artifact.id}/${this.#sign(artifact.scopeId, artifact.id, artifact.etag)}/${encodeURIComponent(artifact.filename)}`;
  }

  /** The bytes a preview URL names, or null when the signature is not for the current version. */
  preview(scopeId: string, id: string, signature: string): { artifact: RepoArtifact; data: Buffer } | null {
    let artifact: RepoArtifact;
    try {
      artifact = this.get(scopeId, id);
    } catch {
      return null;
    }
    const expected = Buffer.from(this.#sign(scopeId, id, artifact.etag));
    const given = Buffer.from(String(signature ?? ''));
    if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
    try {
      return this.bytes(scopeId, id);
    } catch {
      return null;
    }
  }

  /** A per-session secret for the session's own MCP endpoint. */
  sessionToken(sessionId: string): string {
    return crypto.createHmac('sha256', this.#secret).update(`mcp/${sessionId}`).digest('base64url');
  }

  checkSessionToken(sessionId: string, token: string): boolean {
    const expected = Buffer.from(this.sessionToken(sessionId));
    const given = Buffer.from(String(token ?? ''));
    return expected.length === given.length && crypto.timingSafeEqual(expected, given);
  }
}

/** The headers a preview response carries: HTML and SVG run in an opaque, script-only sandbox. */
export function previewHeaders(artifact: Pick<RepoArtifact, 'kind' | 'mime' | 'filename'>, download: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': artifact.kind === 'markdown' || artifact.kind === 'text' ? 'text/plain; charset=utf-8' : artifact.kind === 'html' ? 'text/html; charset=utf-8' : artifact.mime,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cache-control': 'private, max-age=3600',
  };
  if (artifact.kind === 'html' || artifact.mime === 'image/svg+xml') {
    headers['content-security-policy'] = 'sandbox allow-scripts allow-forms allow-popups allow-modals';
  }
  if (download || artifact.kind === 'file') {
    headers['content-disposition'] = `attachment; filename="${artifact.filename.replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(artifact.filename)}`;
  }
  return headers;
}
