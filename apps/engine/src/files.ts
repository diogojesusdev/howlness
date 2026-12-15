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

const MAX_SEARCH_VISITS = 20_000;

/**
 * Paths matching `query` (case-insensitive), for the Artifacts filter. Skips the
 * same generated folders as `listTree`, never descends into hidden folders (tool
 * state such as .git, .dev-data or a worktree store) and stops after `limit`
 * hits, so a broad query cannot walk an entire checkout.
 */
export function searchFiles(root: string, query: string, limit = 200): FileEntry[] {
  const needle = query.trim().toLowerCase();
  const found: FileEntry[] = [];
  if (!needle) return found;
  let visited = 0;

  const walk = (dir: string, prefix: string): void => {
    if (found.length >= limit || visited > MAX_SEARCH_VISITS) return;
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
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.')) continue;
        if (rel.toLowerCase().includes(needle)) found.push({ path: rel, name: entry.name, dir: true, size: 0 });
        walk(full, rel);
      } else if (entry.isFile() && rel.toLowerCase().includes(needle)) {
        let size = 0;
        try {
          size = fs.statSync(full).size;
        } catch {
          size = 0;
        }
        found.push({ path: rel, name: entry.name, dir: false, size });
      }
      if (found.length >= limit || visited > MAX_SEARCH_VISITS) return;
    }
  };

  walk(safeJoin(root, ''), '');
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

/** Hover reads stay within added workspaces. Other explicit destinations can still be opened by the user. */
export function referencedFile(root: string, reference: string, scopes: Array<{ id: string; path: string }>) {
  if (!reference.trim()) throw new SafePathError('A file path is required.');
  const full = path.resolve(root, reference);
  const candidates = [...scopes].sort((a, b) => b.path.length - a.path.length);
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
  return { path: full, absolutePath: full, scopeId: null, unavailable: true };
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
