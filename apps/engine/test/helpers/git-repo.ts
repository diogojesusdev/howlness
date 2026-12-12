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
    const git = (...args: string[]) => execFileSync('git', ['-C', template!, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      stdio: 'pipe', windowsHide: true, env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    });
    git('init', '-q', '-b', 'main');
    git('add', '-A');
    git('commit', '-q', '-m', 'start');
    templates.set(key, template);
  }
  fs.cpSync(template, dir, { recursive: true, preserveTimestamps: true });
  if (options.remote) {
    fs.appendFileSync(path.join(dir, '.git', 'config'), `[remote "origin"]\n\turl = ${options.remote}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
  }
  return dir;
}
