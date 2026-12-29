import fs from 'node:fs';
import path from 'node:path';
import { exec } from '../../exec.js';

const GIT_TIMEOUT_MS = 10_000;
const norm = (file: string) => path.resolve(file).toLowerCase();
/** The long, symlink-free form of a folder, so it compares with what git prints (Windows temp folders are 8.3 short names). */
const realFolder = (folder: string) => {
  try {
    return fs.realpathSync.native(folder);
  } catch {
    return folder;
  }
};

const mtime = (file: string): number => {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
};

/**
 * When each file last changed: its last commit when git has it unchanged, its mtime when it is new or edited (or the
 * folder is not a git repo). Commit times keep a fresh clone or a pull from making every file look just written.
 */
export async function readFileTimes(root: string, paths: string[]): Promise<Record<string, number>> {
  const times: Record<string, number> = {};
  if (!paths.length) return times;
  const folder = commonFolder(paths);
  const top = await exec('git', ['rev-parse', '--show-toplevel'], { cwd: root, timeoutMs: GIT_TIMEOUT_MS }).catch(() => null);
  if (!top || top.code !== 0) {
    for (const file of paths) times[file] = mtime(path.resolve(root, file));
    return times;
  }
  const toplevel = realFolder(top.stdout.trim());
  const base = realFolder(root);
  const [status, log] = await Promise.all([
    exec('git', ['-c', 'core.quotepath=off', 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', folder], { cwd: root, timeoutMs: GIT_TIMEOUT_MS }),
    exec('git', ['-c', 'core.quotepath=off', 'log', '-n', '300', '--format=%x01%ct', '--name-only', '--', folder], { cwd: root, timeoutMs: GIT_TIMEOUT_MS }),
  ]).catch(() => [null, null] as const);
  const dirty = new Set<string>();
  for (const entry of status?.code === 0 ? status.stdout.split('\0') : []) {
    if (entry.length > 3) dirty.add(norm(path.resolve(toplevel, entry.slice(3))));
  }
  const committed = new Map<string, number>();
  if (log?.code === 0) {
    let at = 0;
    for (const line of log.stdout.split('\n')) {
      if (line.startsWith('\u0001')) {
        at = Number(line.slice(1)) * 1000;
        continue;
      }
      const file = line.trim();
      if (!file || !at) continue;
      const key = norm(path.resolve(toplevel, file));
      if (!committed.has(key)) committed.set(key, at);
    }
  }
  for (const file of paths) {
    const absolute = path.resolve(root, file);
    const key = norm(path.resolve(base, file));
    times[file] = dirty.has(key) || !committed.has(key) ? mtime(absolute) : committed.get(key)!;
  }
  return times;
}

/** The deepest folder that holds every path (the change folder, for a change's files). */
function commonFolder(paths: string[]): string {
  const parts = paths.map((file) => file.split('/').slice(0, -1));
  const first = parts[0] ?? [];
  let depth = first.length;
  for (const other of parts) {
    let index = 0;
    while (index < depth && other[index] === first[index]) index += 1;
    depth = index;
  }
  return first.slice(0, depth).join('/') || '.';
}
