import fs from 'node:fs';
import path from 'node:path';
import { searchFiles } from '../../files.js';

/** A folder a code file can be in: one of the code repos a change or workspace works on. */
export interface CodeRoot {
  name: string;
  scopeId: string | null;
  dir: string;
}

export interface CodeFileHit {
  root: string;
  /** Path relative to `root`, with `/` separators. */
  relative: string;
  name: string;
  scopeId: string | null;
}

const isFile = (file: string) => {
  try { return fs.statSync(file).isFile(); } catch { return false; }
};

const inside = (root: string, file: string) => {
  const rel = path.relative(root, file);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : null;
};

/**
 * Where a file a session named lives among the code repos: an absolute path inside one, a path starting with the repo's
 * name (`ui/src/a.ts`), a path relative to the repo, or, failing those, a bare name or tail (`a.ts`, `app/a.ts`) that
 * one file of the repos matches. A name that matches several files is refused rather than guessed.
 */
export function findInCodeRoots(roots: CodeRoot[], requested: string): CodeFileHit | null {
  const wanted = requested.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  if (!wanted || !roots.length) return null;
  const hit = (root: CodeRoot, relative: string): CodeFileHit => ({ root: root.dir, relative, name: root.name, scopeId: root.scopeId });

  if (path.isAbsolute(requested.trim())) {
    for (const root of roots) {
      const rel = inside(root.dir, path.resolve(requested.trim()));
      if (rel && isFile(path.join(root.dir, rel))) return hit(root, rel);
    }
    return null;
  }
  for (const root of roots) {
    const names = [root.name, path.basename(root.dir)].map((name) => name.toLowerCase());
    const [first, ...rest] = wanted.split('/');
    if (rest.length && names.includes(first!.toLowerCase()) && isFile(path.join(root.dir, ...rest))) return hit(root, rest.join('/'));
  }
  for (const root of roots) if (isFile(path.join(root.dir, wanted))) return hit(root, wanted);

  const matches: CodeFileHit[] = [];
  for (const root of roots) {
    const tail = wanted.toLowerCase();
    const found = searchFiles(root.dir, path.posix.basename(wanted), 50)
      .filter((entry) => !entry.dir && (entry.path.toLowerCase() === tail || entry.path.toLowerCase().endsWith(`/${tail}`)));
    for (const entry of found) matches.push(hit(root, entry.path));
  }
  return matches.length === 1 ? matches[0]! : null;
}
