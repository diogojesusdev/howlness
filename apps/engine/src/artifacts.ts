import crypto from 'node:crypto';
import path from 'node:path';
import type { ArtifactKind } from '@howlness/protocol';
import { safeJoin } from './files.js';
import { nowIso } from './store.js';

/**
 * An artifact as PI sessions kept it before artifacts moved to the repo collection (`repo-artifacts.ts`): listed in
 * the session meta file, the text either stored by the app or a file in the session folder. Read only to migrate it.
 */
export interface SessionArtifact {
  id: string;
  title: string;
  summary?: string | null;
  kind: ArtifactKind;
  source: 'stored' | 'file';
  path: string;
  createdAt: string;
  updatedAt: string;
  revision: number;
}

/** How many artifacts a session kept, at most. */
export const MAX_ARTIFACTS = 30;
/** Largest text the agent may hand over in one call. */
export const MAX_ARTIFACT_CHARS = 1_000_000;
/** Largest text the reader returns; a bigger file is cut and says so. */
export const MAX_ARTIFACT_READ = 600_000;
const MAX_TITLE = 120;
const MAX_SUMMARY = 240;

const MARKDOWN_EXT = /\.(md|markdown|mdx)$/i;

const clip = (value: unknown, max: number): string => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Markdown renders; every other text shows as it is. */
export function artifactKind(path: string): ArtifactKind {
  return MARKDOWN_EXT.test(path) ? 'markdown' : 'text';
}

/** A normal title, one line. */
export const artifactTitle = (value: unknown): string => clip(value, MAX_TITLE);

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

/** The version of a file's bytes an editor started from: a save quoting another one is refused. */
export const etagOf = (data: string | Buffer): string => crypto.createHash('sha1').update(data).digest('hex');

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
