/**
 * Dependency bookkeeping for `land` (scripts/worktree.mjs), kept apart so it can be unit-tested.
 *
 * Landing syncs the primary checkout's files but never its node_modules, and a worktree made with --install keeps an
 * install of its own. Both go stale when main gains a dependency, and the symptom is far from the cause (a type error
 * or a Vite "failed to resolve import"). These helpers name the cause.
 */
import fs from 'node:fs';
import path from 'node:path';

const MANIFEST = /(^|\/)package(-lock)?\.json$/;

/** True when a changed file is a dependency manifest (a package.json or the lockfile), so an install may be due. */
export function changesDependencies(files) {
  return files.some((file) => MANIFEST.test(file));
}

/** `package.json` files of the workspaces (apps/*, packages/*) plus the root one, as paths relative to `root`. */
function manifestDirs(root) {
  const dirs = [''];
  for (const group of ['apps', 'packages']) {
    let names = [];
    try {
      names = fs.readdirSync(path.join(root, group));
    } catch {
      continue;
    }
    for (const name of names) {
      if (fs.existsSync(path.join(root, group, name, 'package.json'))) dirs.push(`${group}/${name}`);
    }
  }
  return dirs;
}

/**
 * Dependencies the manifests under `root` list that the node_modules under `modulesRoot` (default: the same
 * checkout) does not have, as `{ name, workspace }`. Passing both asks "is this install current for that checkout?".
 * A package counts as installed when it sits in the root node_modules (where npm hoists it) or in its own
 * workspace's. Workspace packages (`@howlness/*`) are linked by npm and not checked here.
 */
export function missingDependencies(root, modulesRoot = root) {
  const missing = [];
  for (const dir of manifestDirs(root)) {
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(root, dir, 'package.json'), 'utf8'));
    } catch {
      continue;
    }
    for (const name of Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })) {
      if (name.startsWith('@howlness/')) continue;
      const installed = [path.join(modulesRoot, 'node_modules', name), path.join(modulesRoot, dir, 'node_modules', name)].some((candidate) => fs.existsSync(candidate));
      if (!installed) missing.push({ name, workspace: dir || '(root)' });
    }
  }
  return missing;
}

/** "node-pty, @xterm/xterm and 2 more" — enough to recognise the change without a wall of names. */
export function describeNames(names, limit = 3) {
  const unique = [...new Set(names)];
  if (unique.length <= limit) return unique.join(', ');
  return `${unique.slice(0, limit).join(', ')} and ${unique.length - limit} more`;
}

/** Paths from `git status --porcelain` output, for a message that names what is dirty instead of saying "something". */
export function dirtyFiles(porcelain, limit = 5) {
  const files = porcelain
    .split('\n')
    // The status code is the first word; callers often trim the output, which eats the first line's leading space.
    .map((line) => line.replace(/^\s*\S+\s+/, '').replace(/^.* -> /, '').replace(/^"|"$/g, ''))
    .filter(Boolean);
  const shown = files.slice(0, limit).join(', ');
  return files.length > limit ? `${shown} and ${files.length - limit} more` : shown;
}
