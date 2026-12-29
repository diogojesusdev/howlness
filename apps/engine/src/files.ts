import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { GitFileChange } from '@howlness/protocol';
import { exec } from './exec.js';

export interface FileEntry {
  path: string;
  name: string;
  dir: boolean;
  size: number;
}

const IGNORED = new Set(['node_modules', '.git', 'dist', 'build', 'target', '.next', '.nuxt', '__pycache__', '.venv', 'venv', 'coverage', '.cache', '.idea', '.vscode', 'bin', 'obj']);
const MAX_TREE = 4000;
const MAX_READ = 2 * 1024 * 1024;
const MAX_INDEX_FILES = 20_000;
const MAX_INDEX_VISITS = 60_000;

export class SafePathError extends Error {
  status = 400;
}

/** Resolve a relative path inside a root, refusing anything that escapes it. */
export function safeJoin(root: string, relative: string): string {
  const base = path.resolve(root);
  const target = path.resolve(base, relative || '.');
  const withSep = base.endsWith(path.sep) ? base : `${base}${path.sep}`;
  if (target !== base && !target.startsWith(withSep)) {
    throw new SafePathError('That path is outside the working folder.');
  }
  // A symlink inside the folder must not lead out of it: judge the deepest part that exists, as the OS resolves it.
  const real = realpathOfExisting(target);
  const realBase = realpathOfExisting(base);
  const realSep = realBase.endsWith(path.sep) ? realBase : `${realBase}${path.sep}`;
  if (real !== realBase && !real.startsWith(realSep)) throw new SafePathError('That path is outside the working folder.');
  return target;
}

function realpathOfExisting(target: string): string {
  let current = target;
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync(current), ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return target;
      rest.push(path.basename(current));
      current = parent;
    }
  }
}

export function listTree(root: string, relative = '', depth = 3): FileEntry[] {
  const start = safeJoin(root, relative);
  const entries: FileEntry[] = [];

  const walk = (dir: string, level: number, prefix: string) => {
    if (entries.length >= MAX_TREE || level > depth) return;
    let names: fs.Dirent[] = [];
    try {
      names = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    names.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const entry of names) {
      if (IGNORED.has(entry.name)) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        entries.push({ path: rel, name: entry.name, dir: true, size: 0 });
        walk(full, level + 1, rel);
      } else if (entry.isFile()) {
        let size = 0;
        try {
          size = fs.statSync(full).size;
        } catch {
          size = 0;
        }
        entries.push({ path: rel, name: entry.name, dir: false, size });
      }
      if (entries.length >= MAX_TREE) return;
    }
  };

  walk(start, 0, relative ? relative.replace(/\\/g, '/') : '');
  return entries;
}

/**
 * Every file path under a root, for the UI's index of file names written without their folder: a message says
 * `PromptEditor.svelte`, and making that a link needs to know the workspace holds exactly one of it. `IGNORED`
 * folders and every dot folder are skipped (this checkout's own `.worktrees` holds tens of thousands of files), and
 * the walk stops at a cap: `truncated` then says the answer is partial, and the UI links nothing from a partial one
 * rather than pick between two files.
 */
export function listFiles(root: string, limit = MAX_INDEX_FILES): { files: string[]; truncated: boolean } {
  const files: string[] = [];
  let visits = 0;
  let truncated = false;

  const walk = (dir: string, prefix: string): void => {
    if (truncated) return;
    let names: fs.Dirent[] = [];
    try {
      names = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    names.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of names) {
      if (entry.isDirectory()) {
        if (IGNORED.has(entry.name) || entry.name.startsWith('.')) continue;
        visits += 1;
        if (visits > MAX_INDEX_VISITS) {
          truncated = true;
          return;
        }
        walk(path.join(dir, entry.name), prefix ? `${prefix}/${entry.name}` : entry.name);
      } else if (entry.isFile()) {
        if (files.length >= limit) {
          truncated = true;
          return;
        }
        files.push(prefix ? `${prefix}/${entry.name}` : entry.name);
      }
      if (truncated) return;
    }
  };

  walk(root, '');
  return { files, truncated };
}

const MAX_SEARCH_VISITS = 20_000;
/** How long a folder's file list is reused by `searchFiles`: the reference menu searches on every keystroke. */
const SEARCH_INDEX_TTL_MS = 3000;
const MAX_SEARCH_INDEX = 20_000;

interface SearchEntry {
  path: string;
  name: string;
  dir: boolean;
  lower: string;
}

const searchIndexes = new Map<string, { at: number; entries: SearchEntry[] }>();

/** Drop the cached file list of one folder (or every folder): a file written through the app is found at once. */
export function invalidateSearchFiles(root?: string): void {
  if (root === undefined) searchIndexes.clear();
  else searchIndexes.delete(path.resolve(root));
}

/** Every entry under `root` in the order the search visits it, walked once and reused for SEARCH_INDEX_TTL_MS. */
function searchIndex(root: string): SearchEntry[] {
  const key = path.resolve(root);
  const now = Date.now();
  const cached = searchIndexes.get(key);
  if (cached && now - cached.at < SEARCH_INDEX_TTL_MS) return cached.entries;
  const entries: SearchEntry[] = [];
  let visited = 0;
  const walk = (dir: string, prefix: string): void => {
    if (visited > MAX_SEARCH_VISITS || entries.length >= MAX_SEARCH_INDEX) return;
    let names: fs.Dirent[] = [];
    try {
      names = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    names.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const entry of names) {
      if (IGNORED.has(entry.name)) continue;
      visited += 1;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.')) continue;
        entries.push({ path: rel, name: entry.name, dir: true, lower: rel.toLowerCase() });
        walk(path.join(dir, entry.name), rel);
      } else if (entry.isFile()) {
        entries.push({ path: rel, name: entry.name, dir: false, lower: rel.toLowerCase() });
      }
      if (visited > MAX_SEARCH_VISITS || entries.length >= MAX_SEARCH_INDEX) return;
    }
  };
  walk(safeJoin(root, ''), '');
  searchIndexes.set(key, { at: now, entries });
  if (searchIndexes.size > 32) {
    const stale = [...searchIndexes.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, searchIndexes.size - 32);
    for (const [old] of stale) searchIndexes.delete(old);
  }
  return entries;
}

/**
 * Paths matching `query` (case-insensitive), for the Artifacts filter and the reference menu. Skips the same
 * generated folders as `listTree`, never descends into hidden folders (tool state such as .git, .dev-data or a
 * worktree store) and stops after `limit` hits, so a broad query cannot walk an entire checkout. The walk itself is
 * cached per folder for a few seconds: typing `/src/...` in the menu filters the cached list instead of walking the
 * checkout on every keystroke.
 */
export function searchFiles(root: string, query: string, limit = 200): FileEntry[] {
  const needle = query.trim().toLowerCase();
  const found: FileEntry[] = [];
  if (!needle) return found;
  // Paths come from the walk under the (already safe-joined) root, so matching entries are joined directly: the
  // per-match safeJoin realpath checks are two filesystem round-trips each and the menu asks for a batch on every key.
  const base = path.resolve(root);
  for (const entry of searchIndex(root)) {
    if (!entry.lower.includes(needle)) continue;
    if (entry.dir) {
      found.push({ path: entry.path, name: entry.name, dir: true, size: 0 });
    } else {
      let size = 0;
      try {
        size = fs.statSync(path.join(base, entry.path)).size;
      } catch {
        size = 0;
      }
      found.push({ path: entry.path, name: entry.name, dir: false, size });
    }
    if (found.length >= limit) break;
  }
  return found;
}

const etagOf = (data: string | Buffer): string => crypto.createHash('sha1').update(data).digest('hex');

export function readTextFile(root: string, relative: string): { content: string; truncated: boolean; binary: boolean; etag: string } {
  const file = safeJoin(root, relative);
  const stat = fs.statSync(file);
  if (!stat.isFile()) throw new SafePathError('Not a file.');
  const buffer = fs.readFileSync(file);
  const sample = buffer.subarray(0, 4000);
  const binary = sample.includes(0);
  if (binary) return { content: '', truncated: false, binary: true, etag: '' };
  const truncated = buffer.length > MAX_READ;
  return { content: buffer.subarray(0, MAX_READ).toString('utf8'), truncated, binary: false, etag: etagOf(buffer) };
}

/** Hover reads come from added workspaces; a file outside them gets the guarded plain-text preview of `previewOutside`. */
export function referencedFile(root: string, reference: string, scopes: Array<{ id: string; path: string }>, own?: { id: string; path: string }) {
  if (!reference.trim()) throw new SafePathError('A file path is required.');
  const full = path.resolve(root, reference);
  // `root` can be a change's own checkout of the scope's repo: a file there belongs to the scope, under the same path.
  const elsewhere = own && path.resolve(own.path) !== path.resolve(root) ? [{ id: own.id, path: root }] : [];
  const candidates = [...scopes, ...elsewhere].sort((a, b) => b.path.length - a.path.length);
  for (const scope of candidates) {
    try {
      safeJoin(scope.path, full);
    } catch (error) {
      if (error instanceof SafePathError) continue;
      throw error;
    }
    const relative = path.relative(scope.path, full).replace(/\\/g, '/');
    return { ...readTextFile(scope.path, relative), path: relative, scopeId: scope.id, absolutePath: full, unavailable: false };
  }
  return previewOutside(full);
}

const OUTSIDE_PREVIEW_MAX = 64 * 1024;
const SENSITIVE_DIRS = new Set(['.ssh', '.aws', '.gnupg', '.kube', '.azure', '.docker', '.git', '.password-store', 'gcloud', '.howlness']);
const SENSITIVE_NAME = /(^\.env|secret|credential|passw|token|apikey|api[-_]key|private|\.(pem|key|pfx|p12|kdbx|keystore|jks|ppk|asc|gpg)$|^id_(rsa|dsa|ecdsa|ed25519)|^\.(npmrc|netrc|pypirc|git-credentials)$|^(cookies|login data|web data|history)$)/i;

/**
 * A read-only look at a file outside every added folder, for the hover preview. It is plain text only and never
 * rendered as markup by the engine; the guards are about what it may disclose: the path is resolved through symlinks,
 * only a regular text file is read, at most the first 64 KB, and anything that looks like a credential or key store
 * (by folder or file name) stays unavailable, so a path an agent was talked into citing cannot be used to show one.
 */
function previewOutside(requested: string) {
  const unavailable = { path: requested, absolutePath: requested, scopeId: null, unavailable: true as const };
  try {
    const real = fs.realpathSync(requested);
    const parts = real.split(/[\\/]+/).filter(Boolean);
    if (parts.slice(0, -1).some((part) => SENSITIVE_DIRS.has(part.toLowerCase()) || SENSITIVE_NAME.test(part))) return unavailable;
    if (SENSITIVE_NAME.test(parts[parts.length - 1] ?? '')) return unavailable;
    const stat = fs.statSync(real);
    if (!stat.isFile()) return unavailable;
    const fd = fs.openSync(real, 'r');
    try {
      const buffer = Buffer.alloc(Math.min(stat.size, OUTSIDE_PREVIEW_MAX));
      fs.readSync(fd, buffer, 0, buffer.length, 0);
      if (buffer.subarray(0, 4000).includes(0)) return { ...unavailable, content: '', truncated: false, binary: true, etag: '' , unavailable: false as const };
      return { content: buffer.toString('utf8'), truncated: stat.size > OUTSIDE_PREVIEW_MAX, binary: false, etag: etagOf(buffer), path: real, absolutePath: real, scopeId: null, unavailable: false as const };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return unavailable;
  }
}

export class FileConflictError extends Error {
  status = 409;
}

/**
 * Writes a file of the working folder. With `etag` (the version the editor opened),
 * a file that changed on disk since is refused with a 409 unless `force`; a file that
 * did not exist yet has the empty etag. Without `etag` the write is unconditional.
 */
export function writeTextFile(root: string, relative: string, content: string, guard: { etag?: string; force?: boolean } = {}): { etag: string } {
  const file = safeJoin(root, relative);
  if (guard.etag !== undefined && !guard.force) {
    let current = '';
    try {
      current = etagOf(fs.readFileSync(file));
    } catch {
      current = '';
    }
    if (current !== guard.etag) throw new FileConflictError('The file changed on disk since it was opened (the agent may have written it).');
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  invalidateSearchFiles(root);
  return { etag: etagOf(Buffer.from(content, 'utf8')) };
}

export async function gitChanges(root: string): Promise<GitFileChange[]> {
  const result = await exec('git', ['status', '--porcelain'], { cwd: root });
  if (result.code !== 0) return [];
  return result.stdout
    .split('\n')
    .filter((line) => line.trim().length > 2)
    .map((line) => {
      const status = line.slice(0, 2).trim();
      const raw = line.slice(3).trim().replace(/^"|"$/g, '');
      const renamed = raw.split(' -> ');
      return {
        path: renamed[renamed.length - 1] ?? raw,
        status,
        staged: !line.startsWith(' ') && !line.startsWith('?'),
      };
    });
}
