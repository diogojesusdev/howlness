import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * A built copy of the page for the dev window (`dev-electron.mjs --built`, which the desktop shortcut uses).
 *
 * Vite compiles every module the page imports on each launch, which keeps the loader on screen for seconds (a lot
 * more while other sessions are using the CPU). The installed app has nothing to compile: it serves dist/. This
 * keeps the same kind of build in .dev-cache/page, tagged with a hash of everything it was built from, so a launch
 * whose sources have not changed loads the page straight away, through the same app:// protocol and CSP the
 * installed app uses.
 */

/** Everything `vite build` reads for the page, relative to the repository root. */
const SOURCES = [
  'apps/desktop/src',
  'apps/desktop/public',
  'apps/desktop/index.html',
  'apps/desktop/vite.config.ts',
  'apps/desktop/svelte.config.js',
  'apps/desktop/package.json',
  'packages/protocol/src',
  'packages/protocol/package.json',
  'package-lock.json',
];

const STAMP = '.source-hash';
const isTest = (file) => /\.test\.[cm]?[jt]s$/.test(file);

export function pageDirs(root) {
  const cache = path.join(root, '.dev-cache');
  return { page: path.join(cache, 'page'), next: path.join(cache, 'page-next') };
}

function* files(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : 1));
  for (const entry of entries) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(full);
    else if (!isTest(entry.name)) yield full;
  }
}

/** A hash of the page's sources: their paths and contents, so a touched-but-unchanged file does not count. */
export function sourceHash(root) {
  const hash = crypto.createHash('sha256');
  for (const source of SOURCES) {
    const full = path.join(root, source);
    let stat;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    for (const file of stat.isDirectory() ? files(full) : [full]) {
      hash.update(path.relative(root, file).replaceAll('\\', '/'));
      hash.update('\0');
      try {
        hash.update(fs.readFileSync(file));
      } catch {
        // deleted while reading: the next hash will differ anyway
      }
      hash.update('\0');
    }
  }
  return hash.digest('hex');
}

/** True when the built page matches the sources as they are now. */
export function pageIsFresh(root, hash = sourceHash(root)) {
  const { page } = pageDirs(root);
  try {
    return fs.readFileSync(path.join(page, STAMP), 'utf8').trim() === hash && fs.existsSync(path.join(page, 'index.html'));
  } catch {
    return false;
  }
}

/**
 * Builds the page into .dev-cache/page-next and swaps it in. The old copy stays in place until the new one is
 * complete, so a failed or interrupted build leaves the last good page serving. Resolves { ok, hash, error }.
 */
export function buildPage(root, { log = () => {} } = {}) {
  const { page, next } = pageDirs(root);
  const hash = sourceHash(root);
  fs.rmSync(next, { recursive: true, force: true });
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--outDir', next, '--emptyOutDir'], {
      cwd: path.join(root, 'apps', 'desktop'),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    // Behind whatever the user is doing: a build is never urgent.
    try {
      if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // not permitted: it just runs at normal priority
    }
    let output = '';
    const keep = (chunk) => { output = (output + chunk).slice(-4000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', (error) => resolve({ ok: false, hash, error: error.message }));
    child.on('exit', (code) => {
      if (code !== 0 || !fs.existsSync(path.join(next, 'index.html'))) {
        fs.rmSync(next, { recursive: true, force: true });
        const tail = output.trim().split(/\r?\n/).filter((line) => !/^\s+at /.test(line)).slice(-8).join('\n');
        resolve({ ok: false, hash, error: `vite build exited with ${code}\n${tail}` });
        return;
      }
      try {
        fs.writeFileSync(path.join(next, STAMP), hash);
        fs.rmSync(page, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        fs.renameSync(next, page);
      } catch (error) {
        resolve({ ok: false, hash, error: `could not put the new page in place: ${error instanceof Error ? error.message : error}` });
        return;
      }
      log(`page built in ${((Date.now() - started) / 1000).toFixed(1)}s`);
      resolve({ ok: true, hash });
    });
  });
}

/**
 * Keeps the built page current while the launcher runs: rebuilds a few seconds after the sources stop changing
 * (a landing rewrites many files at once), and calls onBuilt after each successful build. `stop()` ends it.
 */
export function keepPageBuilt(root, { onBuilt = () => {}, log = console.log, quietMs = 4000 } = {}) {
  let timer = null;
  let running = false;
  let again = false;
  let stopped = false;

  async function refresh() {
    if (stopped) return;
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        if (pageIsFresh(root)) continue;
        const result = await buildPage(root, { log: (line) => log(`howlness: ${line}`) });
        if (stopped) return;
        if (result.ok) onBuilt();
        else log(`howlness: the page did not build; the last good copy stays in use.\n${result.error}`);
      } while (again && !stopped);
    } finally {
      running = false;
    }
  }

  const schedule = (file) => {
    if (file && (isTest(String(file)) || String(file).includes('node_modules'))) return;
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), quietMs);
  };
  const watchers = [];
  for (const source of SOURCES) {
    const full = path.join(root, source);
    try {
      const isDir = fs.statSync(full).isDirectory();
      watchers.push(fs.watch(full, { recursive: isDir }, (_event, file) => schedule(file)));
    } catch {
      // a source that does not exist (or cannot be watched) simply is not followed
    }
  }
  for (const watcher of watchers) watcher.on('error', () => undefined);

  void refresh();
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      for (const watcher of watchers) watcher.close();
    },
  };
}
