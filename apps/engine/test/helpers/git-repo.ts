import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './tmp.js';

/**
 * A git repo with one commit, copied from a template instead of built with `git init`, `add` and `commit`.
 *
 * Starting a git process costs 0.5-1 s on the Windows machines these tests run on (antivirus scans every
 * executable launch, and landings run several suites at once), so three spawns per repo made a single test
 * with two repos take 5 s before it asserted anything. The first request for a given date and file set builds
 * the template with real git; every later one is a file copy, which spawns nothing.
 */
const templates = new Map<string, string>();

process.on('exit', () => {
  for (const dir of templates.values()) fs.rmSync(dir, { recursive: true, force: true });
});

export interface RepoOptions {
  /** Author and committer date of the one commit. */
  date?: string;
  /** Files in the commit, by path relative to the repo. */
  files?: Record<string, string>;
  /** URL of an `origin` remote to record (written to the config; nothing is contacted). */
  remote?: string | null;
}

const DEFAULT_FILES = { 'src/index.ts': 'export const a = 1;\n' };

/**
 * Copies a folder tree file by file, keeping each file's mode and times. Node's own `fs.cpSync` is not used: its
 * native directory fast path (no `filter`) failed on macOS copying a git template's `.git/objects` (nodejs/node#63970),
 * and this helper has to behave the same on every platform.
 */
function copyTree(src: string, dest: string): void {
  fs.mkdirSync(dest, { recursive: true });
  const dirStat = fs.statSync(src);
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyTree(from, to);
    } else if (entry.isSymbolicLink()) {
      fs.symlinkSync(fs.readlinkSync(from), to);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to);
      const stat = fs.statSync(from);
      fs.chmodSync(to, stat.mode);
      fs.utimesSync(to, stat.atime, stat.mtime);
    }
  }
  fs.utimesSync(dest, dirStat.atime, dirStat.mtime);
}

export function committedRepo(dir: string, options: RepoOptions = {}): string {
  const date = options.date ?? '2026-01-01T00:00:00Z';
  const files = options.files ?? DEFAULT_FILES;
  const key = JSON.stringify([date, files]);
  let template = templates.get(key);
  if (!template) {
    template = tempDir('git-template-');
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(template, file)), { recursive: true });
      fs.writeFileSync(path.join(template, file), text);
    }
    // No auto maintenance: current git detaches `git maintenance run --auto`, which can repack and prune the loose
    // objects of the template while a later test copies it, and the copy then fails on a vanished object.
    const git = (...args: string[]) => execFileSync('git', [
      '-C', template!,
      '-c', 'user.name=t', '-c', 'user.email=t@example.com',
      '-c', 'gc.auto=0', '-c', 'gc.autoDetach=false', '-c', 'maintenance.auto=false',
      ...args,
    ], {
      stdio: 'pipe', windowsHide: true, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    });
    // No sample hooks (`--template=`): 14 files every copy would carry, more than the rest of the repo.
    git('init', '-q', '-b', 'main', '--template=');
    git('add', '-A');
    git('commit', '-q', '-m', 'start');
    templates.set(key, template);
  }
  copyTree(template, dir);
  if (options.remote) {
    fs.appendFileSync(path.join(dir, '.git', 'config'), `[remote "origin"]\n\turl = ${options.remote}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
  }
  return dir;
}
