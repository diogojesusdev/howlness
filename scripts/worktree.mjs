/**
 * Session worktrees, so parallel agent sessions never edit the same files.
 *
 *   node scripts/worktree.mjs add <slug> [--install] [--base <ref>]
 *   node scripts/worktree.mjs list
 *   node scripts/worktree.mjs ports <slug>
 *   node scripts/worktree.mjs remove <slug> [--force]
 *
 * A worktree shares the repository's history and object store but gets its own
 * checked-out files, so two sessions can build and test different branches at
 * the same time. Dependencies are NOT shared by git: by default this script
 * junctions `.tools` and every `node_modules` from the primary checkout so a
 * new worktree is ready in a second. `--install` does a real `npm install`
 * instead, which is required when the task changes a workspace package
 * (packages/protocol) or the dependency set.
 *
 * Ports are allocated per slug and recorded in `.worktrees/ports.json`, so
 * several dev servers can run side by side without fighting over 8787/1420.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checksFor, failedTestFile, landingHooks, retryOf, testWorkers } from './lib/landing-checks.mjs';
import { changesDependencies, describeNames, dirtyFiles, missingDependencies } from './lib/landing-deps.mjs';

// Always the primary checkout, even when this script runs from a session's worktree: the queue, lock and logs are shared.
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = (() => {
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: scriptDir, encoding: 'utf8', windowsHide: true }).trim();
    return path.resolve(common, '..');
  } catch {
    return path.resolve(scriptDir, '..');
  }
})();
const worktrees = path.join(root, '.worktrees');
const portsFile = path.join(worktrees, 'ports.json');

const LINKED_DEPS = ['node_modules', 'apps/engine/node_modules', 'apps/desktop/node_modules', 'packages/protocol/node_modules'];
const isWindows = process.platform === 'win32';
// The pinned Node (scripts/lib/pinned-node.mjs; kept inline because the landing tests copy this script on its own).
const NODE_BIN = isWindows ? path.join(root, '.tools', 'node', 'node.exe') : path.join(root, '.tools', 'node', 'bin', 'node');
const toPosix = (value) => value.split(path.sep).join('/');

function git(args, cwd = root) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

/** Set while the landing worker runs: a failure then stops one entry, not the whole process. */
let failThrows = false;

function fail(message) {
  if (failThrows) throw new LandStop('failed', message);
  console.error(`worktree: ${message}`);
  process.exit(1);
}

function slugOf(argv) {
  const slug = argv[0];
  if (!slug) fail('missing <slug> (short, lower-case, dashes: e.g. fix-scope-rail)');
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) fail(`invalid slug "${slug}": use lower-case letters, digits and dashes`);
  return slug;
}

function branchOf(slug) {
  return `howl/${slug}`;
}

function worktreePathOf(slug) {
  return path.join(worktrees, slug);
}

function readPorts() {
  try {
    return JSON.parse(fs.readFileSync(portsFile, 'utf8'));
  } catch {
    return {};
  }
}

function writePorts(ports) {
  fs.mkdirSync(worktrees, { recursive: true });
  fs.writeFileSync(portsFile, `${JSON.stringify(ports, null, 2)}\n`);
}

/** Lowest free slot, so two sessions never share an engine or UI port. */
function allocatePorts(slug) {
  const ports = readPorts();
  if (ports[slug]) return ports[slug];
  const taken = new Set(Object.values(ports).map((entry) => entry.slot));
  let slot = 1;
  while (taken.has(slot)) slot += 1;
  const assigned = { slot, engine: 8787 + slot, ui: 1420 + slot };
  ports[slug] = assigned;
  writePorts(ports);
  return assigned;
}

function linkPath(target, link) {
  if (fs.existsSync(link)) return false;
  if (!fs.existsSync(target)) return false;
  fs.symlinkSync(target, link, isWindows ? 'junction' : 'dir');
  return true;
}

function add(argv) {
  const slug = slugOf(argv);
  const install = argv.includes('--install');
  const baseIndex = argv.indexOf('--base');
  const base = baseIndex === -1 ? 'main' : argv[baseIndex + 1];
  const destination = worktreePathOf(slug);
  const branch = branchOf(slug);

  if (fs.existsSync(destination)) fail(`${toPosix(path.relative(root, destination))} already exists`);
  const branches = git(['branch', '--list', branch]);
  if (branches) fail(`branch ${branch} already exists (remove it first, or pick another slug)`);

  fs.mkdirSync(worktrees, { recursive: true });
  git(['-c', 'core.longpaths=true', 'worktree', 'add', '-b', branch, destination, base]);
  console.log(`worktree: ${toPosix(path.relative(root, destination))} on ${branch} (from ${base})`);

  // The pinned Node toolchain is needed with or without --install: the tests refuse to run without it.
  if (!fs.existsSync(NODE_BIN)) {
    console.log(`worktree: warning: ${path.relative(root, NODE_BIN)} not found; set HOWLNESS_NODE to a Node 22.19+ binary`);
  } else {
    linkPath(path.join(root, '.tools'), path.join(destination, '.tools'));
  }

  if (install) {
    console.log('worktree: npm install (full isolation)');
    const result = spawnSync(isWindows ? 'npm.cmd' : 'npm', ['install'], { cwd: destination, stdio: 'inherit', shell: isWindows });
    if (result.status !== 0) fail('npm install failed; the worktree is still registered');
  } else {
    let linked = 0;
    for (const relative of LINKED_DEPS) {
      if (linkPath(path.join(root, relative), path.join(destination, relative))) linked += 1;
    }
    console.log(`worktree: linked ${linked} node_modules/toolchain paths from the primary checkout`);
    console.log('worktree: note: a workspace edit here (packages/protocol) still resolves to the primary copy; use --install for that');
  }

  const ports = allocatePorts(slug);
  console.log(`\nPorts for this session (slot ${ports.slot}):`);
  console.log(`  HOWLNESS_PORT=${ports.engine}      # engine`);
  console.log(`  HOWLNESS_UI_PORT=${ports.ui}       # vite`);
  console.log(`  HOWLNESS_DATA_DIR=${toPosix(path.join(destination, '.dev-data'))}\n`);
}

function list() {
  const raw = git(['worktree', 'list', '--porcelain']);
  const ports = readPorts();
  const rootPosix = toPosix(root);
  const entries = raw
    .split('\n\n')
    .map((block) => Object.fromEntries(block.split('\n').map((line) => [line.split(' ')[0], line.slice(line.indexOf(' ') + 1)])))
    .filter((entry) => entry.worktree);
  for (const entry of entries) {
    const brief = entry.branch ? entry.branch.replace('refs/heads/', '') : '(detached)';
    const where = toPosix(entry.worktree);
    const isPrimary = where === rootPosix;
    const label = isPrimary ? '(primary)' : toPosix(path.relative(root, entry.worktree));
    const assigned = ports[path.basename(entry.worktree)];
    const dirty = isPrimary ? '' : git(['status', '--porcelain'], entry.worktree) ? '  dirty' : '';
    const suffix = assigned ? `  engine ${assigned.engine} / ui ${assigned.ui}` : '';
    console.log(`  ${label.padEnd(30)} ${brief.padEnd(24)}${suffix}${dirty}`);
  }
}

function portsFor(argv) {
  const slug = slugOf(argv);
  const assigned = allocatePorts(slug);
  console.log(`HOWLNESS_PORT=${assigned.engine}`);
  console.log(`HOWLNESS_UI_PORT=${assigned.ui}`);
}

function remove(argv) {
  const slug = slugOf(argv);
  const force = argv.includes('--force');
  teardown(slug, force);
  console.log(`worktree: removed ${slug}`);
}

/**
 * Deletes every symlink/junction inside a worktree, outermost first, without
 * following it. The worktree links `.tools` and node_modules to the primary
 * checkout, and a recursive delete that follows one of those links damages the
 * primary checkout instead of the worktree.
 */
function unlinkReparsePoints(dir, depth = 0) {
  if (depth > 16) return 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let removed = 0;
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    let stat;
    try {
      stat = fs.lstatSync(full);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) {
      try {
        fs.unlinkSync(full);
        removed += 1;
      } catch {
        try {
          fs.rmdirSync(full); // a Windows junction needs rmdir, never a recursive delete
          removed += 1;
        } catch {
          // leave it: git will refuse rather than delete through it
        }
      }
      continue;
    }
    if (stat.isDirectory()) removed += unlinkReparsePoints(full, depth + 1);
  }
  return removed;
}

function containsReparsePoints(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) return true;
    if (stat.isDirectory() && containsReparsePoints(full)) return true;
  }
  return false;
}

/** Absolute paths that must exist after a worktree is removed. */
const PRIMARY_MARKERS = ['package.json', 'apps/engine/src/main.ts', 'apps/desktop/package.json', 'packages/protocol/src/index.ts'];

/** Unregisters the worktree, deletes its branch and frees its ports. */
function teardown(slug, force) {
  const destination = worktreePathOf(slug);
  if (!fs.existsSync(destination)) fail(`no worktree at ${toPosix(path.relative(root, destination))}`);
  // A teardown may only ever delete inside .worktrees/<slug>.
  if (!path.resolve(destination).startsWith(`${path.resolve(worktrees)}${path.sep}`)) {
    fail(`refusing to remove ${destination}: it is not a worktree under .worktrees`);
  }
  if (!force) {
    const dirty = git(['status', '--porcelain'], destination);
    if (dirty) {
      console.error(dirty);
      fail(`refusing to remove ${slug}: it has uncommitted changes (commit, or pass --force)`);
    }
  }
  const unlinked = unlinkReparsePoints(destination);
  if (unlinked > 0) console.log(`worktree: unlinked ${unlinked} link${unlinked === 1 ? '' : 's'} before deleting`);
  // core.longpaths: a worktree checkout contains paths deeper than MAX_PATH.
  try {
    git(['-c', 'core.longpaths=true', 'worktree', 'remove', ...(force ? ['--force'] : []), destination]);
  } catch {
    // Git refused to finish the delete: unregister it, then delete the folder
    // (every link is already gone, so this cannot reach the primary checkout).
    console.log('worktree: git could not delete it; pruning and deleting the folder directly');
    try {
      git(['-c', 'core.longpaths=true', 'worktree', 'prune']);
    } catch {
      // prune is best effort
    }
    const target = isWindows ? `\\\\?\\${path.resolve(destination)}` : destination;
    try {
      fs.rmSync(target, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      fail(`could not delete ${toPosix(path.relative(root, destination))}: ${error.message}`);
    }
  }
  try {
    git(['branch', '-D', branchOf(slug)]);
  } catch {
    // the branch was already gone, or is unmerged and protected
  }
  const ports = readPorts();
  if (ports[slug]) {
    delete ports[slug];
    writePorts(ports);
  }
  // The primary checkout is the one thing a teardown must never damage.
  const missing = PRIMARY_MARKERS.filter((marker) => !fs.existsSync(path.join(root, marker)));
  if (missing.length > 0) {
    fail(`teardown reached the primary checkout (missing: ${missing.join(', ')}). Restore it with: git restore --source HEAD -- .`);
  }
}

/* ---- Landing queue -------------------------------------------------------
 * `land <slug>` adds the branch to .worktrees/landing-queue.json and returns.
 * Whichever process holds .worktrees/landing.lock works through the queue, so
 * landings run one at a time without a session waiting on another's verify.
 * A conflict or a failing check marks that entry and the queue moves on.
 * The full log of each entry is written step by step to .worktrees/logs/<entry>.log.
 */

const queueFile = path.join(worktrees, 'landing-queue.json');
const lockDir = path.join(worktrees, 'landing.lock');
const logsDir = path.join(worktrees, 'logs');
const TERMINAL = new Set(['landed', 'failed', 'needs-attention']);

/** A landing that stops one entry. `status` is what the queue records. */
class LandStop extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const queueMutex = path.join(worktrees, 'landing-queue.mutex');

/**
 * Serialises read-modify-write of the queue file. Without it a session queuing a branch could overwrite the worker's
 * "landed" with a stale copy, and the branch would be landed twice.
 */
function withQueueLock(fn) {
  fs.mkdirSync(worktrees, { recursive: true });
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.mkdirSync(queueMutex);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        // Held for milliseconds; one that is older was left by a process that died.
        if (Date.now() - fs.statSync(queueMutex).mtimeMs > 5000) fs.rmSync(queueMutex, { recursive: true, force: true });
      } catch {
        // already gone
      }
      if (attempt > 400) throw new Error('the landing queue stayed locked');
      sleep(25);
    }
  }
  try {
    return fn();
  } finally {
    fs.rmSync(queueMutex, { recursive: true, force: true });
  }
}

function readQueue() {
  try {
    return JSON.parse(fs.readFileSync(queueFile, 'utf8'));
  } catch {
    return [];
  }
}

/** Writes through a temp file. Windows can refuse the rename while a reader has the file open, so retry. */
function writeQueue(entries) {
  fs.mkdirSync(worktrees, { recursive: true });
  const tmp = `${queueFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(entries.slice(-100), null, 2)}\n`);
  for (let attempt = 1; ; attempt += 1) {
    try {
      fs.renameSync(tmp, queueFile);
      return;
    } catch (error) {
      if (attempt >= 10) throw error;
      sleep(100 * attempt);
    }
  }
}

/** Changes one entry. `patch` is an object, or a function that edits the entry in place. */
function updateEntry(id, patch) {
  withQueueLock(() => {
    const entries = readQueue();
    const entry = entries.find((item) => item.id === id);
    if (!entry) return;
    if (typeof patch === 'function') patch(entry);
    else Object.assign(entry, patch);
    entry.at = new Date().toISOString();
    writeQueue(entries);
  });
}

/** Adds the branch to the queue unless it is already waiting or running. */
function enqueue(slug) {
  return withQueueLock(() => {
    const entries = readQueue();
    const open = entries.find((entry) => entry.slug === slug && (entry.status === 'queued' || entry.status === 'running'));
    if (open) return open;
    const now = new Date().toISOString();
    const entry = { id: `${slug}-${Date.now()}`, slug, branch: branchOf(slug), status: 'queued', reason: '', at: now, queuedAt: now };
    entries.push(entry);
    writeQueue(entries);
    return entry;
  });
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** Takes the landing lock. A lock whose holder is gone is stale; a lock with no pid yet is held for 10 s. */
function acquireLock() {
  fs.mkdirSync(worktrees, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.mkdirSync(lockDir);
      fs.writeFileSync(path.join(lockDir, 'pid'), String(process.pid));
      return true;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    let holder = 0;
    try {
      holder = Number(fs.readFileSync(path.join(lockDir, 'pid'), 'utf8'));
    } catch {
      holder = 0;
    }
    if (holder ? pidAlive(holder) : Date.now() - fs.statSync(lockDir).mtimeMs < 10_000) return false;
    fs.rmSync(lockDir, { recursive: true, force: true });
  }
  return false;
}

function releaseLock() {
  fs.rmSync(lockDir, { recursive: true, force: true });
}

const STEP_TIMEOUT_MS = 15 * 60_000;
const cacheDir = path.join(worktrees, 'check-cache');

/** Kills a child and everything it started (npm starts the real tool). */
function killTree(child) {
  if (!child.pid) return;
  if (isWindows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  else child.kill('SIGKILL');
}

/**
 * Runs one check and streams its output to the entry's log as it arrives, each line tagged with the step name.
 * Resolves with { ok, seconds, output (the tail), failedFiles (test files reported as failed), timedOut }; never rejects.
 */
function runStep(id, step, cwd, running) {
  fs.mkdirSync(logsDir, { recursive: true });
  const log = path.join(logsDir, `${id}.log`);
  const started = Date.now();
  fs.appendFileSync(log, `\n### ${step.name}: ${step.command} ${step.args.join(' ')}\n`);
  return new Promise((resolve) => {
    const child = spawn(isWindows && step.command === 'npm' ? 'npm.cmd' : step.command, step.args, {
      cwd, shell: isWindows, windowsHide: true, env: step.env ? { ...process.env, ...step.env } : process.env,
    });
    running.add(child);
    let tail = '';
    let pending = '';
    let timedOut = false;
    const failedFiles = new Set();
    const take = (chunk) => {
      pending += chunk.toString();
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      if (lines.length === 0) return;
      for (const line of lines) {
        const file = failedTestFile(line);
        if (file) failedFiles.add(file);
      }
      const text = lines.map((line) => `[${step.name}] ${line.replace(/\r$/, '')}\n`).join('');
      fs.appendFileSync(log, text);
      tail = (tail + text).slice(-20_000);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    const timer = setTimeout(() => {
      timedOut = true;
      fs.appendFileSync(log, `[${step.name}] timed out after ${STEP_TIMEOUT_MS / 60_000} min\n`);
      killTree(child);
    }, STEP_TIMEOUT_MS);
    const done = (code) => {
      clearTimeout(timer);
      running.delete(child);
      if (pending) take('\n');
      const seconds = Math.round((Date.now() - started) / 100) / 10;
      fs.appendFileSync(log, `### ${step.name} exit ${code} in ${seconds}s\n`);
      resolve({ ok: code === 0, seconds, output: tail, failedFiles: [...failedFiles], timedOut });
    };
    child.on('error', (error) => {
      fs.appendFileSync(log, `[${step.name}] ${error.message}\n`);
      done(1);
    });
    child.on('close', done);
  });
}

/**
 * When a check fails because packages the code now needs were never installed (main gained a dependency after this
 * node_modules was made), say so: the failure itself is a type error or an unresolved import that points nowhere.
 */
function staleInstallHint(cwd) {
  try {
    const missing = missingDependencies(cwd);
    if (missing.length === 0) return '';
    const where = hasLinkedDependencies(cwd) ? 'in the primary checkout (this worktree uses its node_modules)' : `in ${toPosix(path.relative(root, cwd))}`;
    return `; node_modules is missing ${describeNames(missing.map((item) => item.name))}, so run npm install ${where}, then land again`;
  } catch {
    return '';
  }
}

/**
 * How many cores other processes keep busy right now, from two CPU-time samples a second apart (os.loadavg() is
 * always 0 on Windows). Taken before a landing starts its own steps, so it measures the other sessions' work.
 */
async function busyCores(ms = 1000) {
  const sample = () => os.cpus().reduce((sum, cpu) => {
    const { idle, ...rest } = cpu.times;
    return { idle: sum.idle + idle, total: sum.total + idle + Object.values(rest).reduce((a, b) => a + b, 0) };
  }, { idle: 0, total: 0 });
  const before = sample();
  await new Promise((resolve) => setTimeout(resolve, ms));
  const after = sample();
  const total = after.total - before.total;
  if (total <= 0) return 0;
  return Math.round((1 - (after.idle - before.idle) / total) * os.cpus().length);
}

const cacheMark = (tree, step) => path.join(cacheDir, `${tree}-${step}.ok`);

/**
 * Runs a plan's steps all at once. A step that already passed on this exact tree (an earlier attempt, or the entry
 * was requeued) is skipped. A failure that cannot be a flake stops the others. Failed test files (`retryOf`) are run
 * once more after the other steps ended, one suite at a time: failing again fails the landing, passing is recorded in
 * the entry's `flakes`, which land-status shows, so a test that only passes on the retry gets fixed instead of hidden.
 * Returns per-step seconds (0 for a cached pass). Throws LandStop when a step fails.
 */
async function runChecks(entry, plan, cwd, tree) {
  const { id } = entry;
  const timings = {};
  const todo = plan.steps.filter((step) => {
    if (!fs.existsSync(cacheMark(tree, step.name))) return true;
    timings[step.name] = 0;
    return false;
  });
  const publish = (names) => updateEntry(id, { running: names, phase: 'checks', runningSince: new Date().toISOString(), steps: { ...timings } });
  const live = new Set();
  let failed = null;
  const cores = os.availableParallelism();
  const busy = await busyCores();
  const workers = testWorkers(plan, cores, busy);
  fs.mkdirSync(logsDir, { recursive: true });
  fs.appendFileSync(path.join(logsDir, `${id}.log`), `\nTest workers: ${Object.entries(workers).map(([name, count]) => `${name} ${count}`).join(', ') || 'vitest default'} (${cores} cores, ~${busy} busy with other work)\n`);
  const withEnv = (step) => (workers[step.name] ? { ...step, env: { HOWLNESS_TEST_WORKERS: String(workers[step.name]) } } : step);
  const retries = [];
  const pass = (step, result) => {
    timings[step.name] = result.seconds;
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cacheMark(tree, step.name), new Date().toISOString());
  };

  publish(todo.map((step) => step.name));
  const started = Date.now();
  await Promise.all(
    todo.map(async (step) => {
      const result = await runStep(id, withEnv(step), cwd, live);
      if (result.ok) pass(step, result);
      else if (!failed) {
        const again = retryOf(step, result);
        if (again) retries.push({ step, again, result });
        else {
          failed = step;
          for (const child of live) killTree(child);
        }
      }
    }),
  );
  for (const { step, again, result } of failed ? [] : retries) {
    publish([`${step.name} (retry)`]);
    const retry = await runStep(id, { ...withEnv(again), name: `${step.name} (retry)` }, cwd, live);
    if (!retry.ok) {
      failed = step;
      break;
    }
    pass(step, { seconds: Math.round((result.seconds + retry.seconds) * 10) / 10 });
    const flaky = result.failedFiles.length > 0 ? result.failedFiles.map((file) => `${step.name} ${file}`) : [step.name];
    updateEntry(id, (item) => {
      item.flakes = [...new Set([...(item.flakes ?? []), ...flaky])];
    });
  }
  if (failed) {
    throw new LandStop('failed', `${failed.name} failed; log: ${toPosix(path.relative(root, path.join(logsDir, `${id}.log`)))}${staleInstallHint(cwd)}`);
  }
  updateEntry(id, { running: [], steps: { ...timings }, checkSeconds: Math.round((Date.now() - started) / 1000) });
  return timings;
}

function primaryEditClashes(changed) {
  if (git(['rev-parse', '--abbrev-ref', 'HEAD']) !== 'main') return [];
  const edited = [
    ...git(['diff', '--name-only', 'HEAD']).split('\n'),
    ...git(['ls-files', '--others', '--exclude-standard']).split('\n'),
  ].filter(Boolean);
  return changed.filter((file) => edited.some((edit) => file === edit || file.startsWith(`${edit}/`) || edit.startsWith(`${file}/`)));
}

/**
 * Rebases one branch on main, runs its checks, and moves main with a compare-and-swap,
 * so a main that moved during the checks is caught instead of silently overwritten.
 */
async function landOne(entry) {
  const { slug, id, branch } = entry;
  const destination = worktreePathOf(slug);
  const rel = toPosix(path.relative(root, destination));
  if (!fs.existsSync(destination)) throw new LandStop('failed', `no worktree at ${rel}`);
  if (git(['branch', '--show-current'], destination) !== branch) {
    throw new LandStop('needs-attention', `${slug} is not on ${branch}`);
  }
  const uncommitted = git(['status', '--porcelain'], destination);
  if (uncommitted) {
    throw new LandStop('failed', `${slug} has uncommitted changes (${dirtyFiles(uncommitted)}); commit them before landing${/package-lock\.json/.test(uncommitted) ? ' (an npm install rewrites package-lock.json: commit it if you changed dependencies, otherwise git checkout package-lock.json)' : ''}`);
  }

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const base = git(['rev-parse', 'main']);
    const rebase = spawnSync('git', ['rebase', 'main'], { cwd: destination, encoding: 'utf8', windowsHide: true });
    if (rebase.status !== 0) {
      const why = `${rebase.stderr ?? ''}${rebase.stdout ?? ''}`.split('\n').find((line) => /CONFLICT|error|fatal/i.test(line)) ?? '';
      spawnSync('git', ['rebase', '--abort'], { cwd: destination, windowsHide: true });
      throw new LandStop('needs-attention', `rebase onto main failed (${why.trim() || 'see git output'}); rebase ${rel} by hand, then land ${slug} again`);
    }
    const changed = git(['diff', '--name-only', `${base}...HEAD`], destination).split('\n').filter(Boolean);
    // A linked node_modules resolves @howlness/* and every dependency to the primary checkout's copy, so checks of a
    // branch that changes them would pass or fail on code that is not the branch's.
    const dependencyChanges = changed.filter((file) => /^packages\//.test(file) || /(^|\/)package(-lock)?\.json$/.test(file));
    if (dependencyChanges.length > 0 && hasLinkedDependencies(destination)) {
      const more = dependencyChanges.length > 1 ? ` and ${dependencyChanges.length - 1} more` : '';
      throw new LandStop('needs-attention', `${slug} changes ${dependencyChanges[0]}${more}, but its node_modules is linked to the primary checkout, so its checks would test the wrong copy; run node scripts/worktree.mjs install ${slug}, then land ${slug} again`);
    }
    const plan = checksFor(changed);
    updateEntry(id, { reason: `checks: ${plan.label}` });
    const checkedHead = git(['rev-parse', 'HEAD'], destination);
    const tree = git(['rev-parse', 'HEAD^{tree}'], destination);
    await runChecks(entry, plan, destination, tree);

    const head = git(['rev-parse', 'HEAD'], destination);
    const dirtyNow = git(['status', '--porcelain'], destination);
    if (head !== checkedHead || git(['branch', '--show-current'], destination) !== branch || dirtyNow) {
      throw new LandStop('needs-attention', `${slug} changed while its checks were running${dirtyNow ? ` (uncommitted: ${dirtyFiles(dirtyNow)})` : ''}`);
    }
    // The primary checkout is synced to the new main afterwards. Refuse now if it has edits to the same files,
    // so the sync can never half-apply.
    const clash = primaryEditClashes(changed);
    if (clash.length > 0) {
      throw new LandStop('needs-attention', `primary checkout has local edits to ${clash.join(', ')}; commit or revert them, then land ${slug} again`);
    }
    const moved = spawnSync('git', ['update-ref', 'refs/heads/main', head, base], { cwd: root, encoding: 'utf8', windowsHide: true });
    if (moved.status === 0) return { base, head };
    // main moved during the checks: rebase again on the new main and re-run them.
  }
  throw new LandStop('failed', 'main kept moving during verification; land it again');
}

/** Seconds spent pushing, filled in by finishLanding for the entry being landed. */
const finishTimes = {};

/**
 * main gained or changed a dependency: the files in the primary checkout are current now but its node_modules is not,
 * and anyone running the app from there (or any worktree linked to it) fails to resolve the new packages. Installs in
 * the primary checkout, then names the worktrees with an install of their own that are now behind. Never throws.
 */
function refreshDependencies() {
  const notes = [];
  try {
    const lockDirtyBefore = git(['status', '--porcelain', '--', 'package-lock.json']);
    const install = spawnSync(isWindows ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], {
      cwd: root, encoding: 'utf8', shell: isWindows, windowsHide: true, timeout: 10 * 60_000,
    });
    if (install.status === 0) {
      // npm may rewrite the lockfile; main's copy is the one that was verified, and leaving it modified would make
      // the primary checkout "dirty" for the next landing that touches it.
      if (!lockDirtyBefore && git(['status', '--porcelain', '--', 'package-lock.json'])) git(['checkout', '--', 'package-lock.json']);
      notes.push('dependencies changed: ran npm install in the primary checkout');
    } else {
      const reason = `${install.stderr ?? ''}`.trim().split('\n').filter(Boolean).pop() || `exit ${install.status}`;
      notes.push(`dependencies changed but npm install failed in the primary checkout (${reason}); run npm install there`);
    }
    const behind = [];
    for (const entry of git(['worktree', 'list', '--porcelain']).split('\n\n')) {
      const dir = entry.split('\n').find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
      if (!dir || toPosix(dir) === toPosix(root) || !fs.existsSync(path.join(dir, 'node_modules')) || hasLinkedDependencies(dir)) continue;
      const missing = missingDependencies(root, dir);
      if (missing.length > 0) behind.push(`${path.basename(dir)} (${describeNames(missing.map((item) => item.name), 2)})`);
    }
    if (behind.length > 0) notes.push(`worktrees with their own install are now missing packages: run npm install in ${behind.join(', ')}`);
  } catch (error) {
    notes.push(`dependencies changed; could not refresh node_modules (${error.message}); run npm install in the primary checkout`);
  }
  return notes;
}

/** After main has moved: sync the primary checkout. Never pushes (see `pushMain`). Never throws. */
function finishLanding(base, head) {
  const notes = [];
  try {
    if (git(['rev-parse', '--abbrev-ref', 'HEAD']) === 'main') {
      const sync = spawnSync('git', ['read-tree', '-m', '-u', base, head], { cwd: root, encoding: 'utf8', windowsHide: true });
      if (sync.status !== 0) {
        const reason = `${sync.stderr ?? ''}`.trim().split('\n')[0] || `exit ${sync.status}`;
        notes.push(`primary checkout not updated (${reason}); run git read-tree -m -u ${base.slice(0, 7)} ${head.slice(0, 7)} once it is clean`);
      } else if (changesDependencies(git(['diff', '--name-only', base, head]).split('\n').filter(Boolean))) {
        notes.push(...refreshDependencies());
      }
    } else {
      notes.push('primary checkout is not on main, so it was not updated');
    }
  } catch (error) {
    notes.push(`primary checkout not updated: ${error.message}`);
  }
  finishTimes.pushSeconds = 0;
  return notes;
}

/** Pushes main to origin when the user asked for it; `land` never does. Returns notes, empty on success. */
function pushMain() {
  const notes = [];
  try {
    if (git(['remote'], root).split('\n').includes('origin')) {
      const pushEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
      let push = spawnSync('git', ['push', 'origin', 'main'], { cwd: root, encoding: 'utf8', env: pushEnv, windowsHide: true });
      if (push.status !== 0) {
        // Git Credential Manager may hold no login while `gh` does; a GH_TOKEN meant for another host
        // (e.g. GitHub Enterprise) would otherwise override gh's github.com login, so drop it for this retry.
        const { GH_TOKEN: _a, GITHUB_TOKEN: _b, GH_HOST: _c, ...cleanEnv } = pushEnv;
        push = spawnSync('git', ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', 'push', 'origin', 'main'], { cwd: root, encoding: 'utf8', env: cleanEnv, windowsHide: true });
      }
      if (push.status !== 0) {
        const lines = `${push.stderr ?? ''}`.split('\n').map((line) => line.trim()).filter(Boolean);
        // The last line is git's generic "failed to push some refs"; the reason is a hook's own message or a fatal.
        const why = lines.find((line) => /^(howlness|remote|fatal|warning):/.test(line)) || lines[0] || `exit ${push.status}`;
        // Advice about credentials helps only when nothing but git's own rejection explains the failure.
        const refused = lines.some((line) => /^howlness:/.test(line) || /hook declined|pre-push hook/i.test(line));
        notes.push(`landed locally, but the push to origin failed (${why})${refused ? '' : '; sign in to GitHub in a terminal, then run git push origin main'}`);
      }
    }
  } catch (error) {
    notes.push(`push skipped: ${error.message}`);
  }
  return notes;
}

function pushCommand() {
  const notes = pushMain();
  if (notes.length > 0) {
    for (const note of notes) console.error(`push: ${note}`);
    process.exitCode = 1;
  } else console.log('push: main pushed to origin (or there is no origin)');
}

class BatchRecoveryRequired extends Error {}

let batchNote = '';
/** Records why a batch was not used, so the log says so instead of silently landing one branch at a time. */
function skipBatch(reason) {
  batchNote = reason;
  return null;
}

function noteBatchSkip(first, reason) {
  try {
    fs.mkdirSync(logsDir, { recursive: true });
    fs.appendFileSync(path.join(logsDir, `${first.id}.log`), `\nBatch not used: ${reason}\n`);
  } catch {
    // the note is diagnostic only
  }
  return false;
}

/**
 * Batch branches with linear histories that touch only apps/desktop, apps/engine and
 * docs. Anything touching packages/, root files or scripts/ keeps the individual path,
 * as do dependency changes, which the checks above and below still refuse to batch.
 */
function batchCandidate(entry, base) {
  const cwd = worktreePathOf(entry.slug);
  if (!fs.existsSync(cwd) || git(['status', '--porcelain'], cwd)) return skipBatch('candidate check 1');
  if (git(['branch', '--show-current'], cwd) !== entry.branch) return skipBatch('candidate check 2');
  if (!hasLinkedDependencies(cwd)) return skipBatch('candidate check 3');
  for (const relative of [...LINKED_DEPS, '.tools']) {
    const source = path.join(root, relative);
    const local = path.join(cwd, relative);
    if (fs.existsSync(source) !== fs.existsSync(local)) return skipBatch('candidate check 4');
    if (fs.existsSync(local) && !fs.lstatSync(local).isSymbolicLink()) return skipBatch(`candidate check 5: ${relative} is not a link`);
    // The native resolver gives the final path: a short 8.3 name (C:\Users\RUNNER~1) and its long form compare equal.
    if (fs.existsSync(local) && fs.realpathSync.native(local) !== fs.realpathSync.native(source)) {
      return skipBatch(`candidate check 5: ${relative} links to ${fs.realpathSync.native(local)}, not ${fs.realpathSync.native(source)}`);
    }
  }
  const head = git(['rev-parse', 'HEAD'], cwd);
  const ancestor = git(['merge-base', base, head], cwd);
  const range = `${ancestor}..${head}`;
  if (git(['rev-list', '--merges', range], cwd)) return skipBatch('candidate check 6');
  const commits = git(['rev-list', '--reverse', range], cwd).split('\n').filter(Boolean);
  if (git(['log', '--format=%G?', range], cwd).split('\n').some((signature) => signature !== 'N')) return skipBatch('candidate check 7');
  const changed = git(['diff', '--name-only', `${base}...${head}`], cwd).split('\n').filter(Boolean);
  if (!commits.length || !changed.length) return skipBatch('candidate check 8');
  if (changed.some((file) => !/^apps\/(desktop|engine)\//.test(file) && !/\.md$/i.test(file))) return skipBatch('candidate check 9');
  if (changed.some((file) => /(^|\/)(package(-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/i.test(file))) return skipBatch('candidate check 10');
  return { entry, cwd, head, commits, changed };
}

function batchesRespectGitConfig() {
  const configuredHooks = spawnSync('git', ['config', '--get', 'core.hooksPath'], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (configuredHooks.status !== 1) return skipBatch('git config check 1');
  for (const args of [['--get', 'core.attributesFile'], ['--get-regexp', '^filter\\.']]) {
    const config = spawnSync('git', ['config', '--local', ...args], { cwd: root, encoding: 'utf8', windowsHide: true });
    if (config.status !== 1) return skipBatch('git config check 2');
  }
  if (fs.existsSync(path.resolve(root, git(['rev-parse', '--git-path', 'info/attributes'])))) return skipBatch('git config check 3');
  const signed = spawnSync('git', ['config', '--bool', '--get', 'commit.gpgsign'], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (signed.status !== 0 && signed.status !== 1) return skipBatch('git config check 4');
  if (signed.status === 0 && signed.stdout.trim() === 'true') return skipBatch('git config check 5');
  const hooks = path.resolve(root, git(['rev-parse', '--git-path', 'hooks']));
  const active = fs.existsSync(hooks) ? landingHooks(fs.readdirSync(hooks)) : [];
  return active.length === 0 || skipBatch(`hooks present: ${active.join(',')}`);
}

function updateBatch(ids, patch) {
  withQueueLock(() => {
    const entries = readQueue();
    for (const id of ids) {
      const entry = entries.find((item) => item.id === id);
      if (!entry) throw new Error(`landing queue lost ${id}`);
      Object.assign(entry, patch(entry), { at: new Date().toISOString() });
    }
    writeQueue(entries);
  });
}

/**
 * Tests a combined tree in a separate clone. A batch that cannot be staged or
 * verified falls back to the existing one-branch path; source worktrees are
 * never rebased or edited by this path.
 */
async function tryLandBatch(first) {
  batchNote = '';
  if (!batchesRespectGitConfig()) return noteBatchSkip(first, batchNote);
  const base = git(['rev-parse', 'main']);
  const queued = [first, ...readQueue().filter((entry) => entry.status === 'queued')].slice(0, 4);
  if (queued.length < 2) return false;
  const candidates = [];
  for (const entry of queued) {
    let candidate;
    try {
      candidate = batchCandidate(entry, base);
    } catch (error) {
      batchNote = `${entry.slug}: ${error.message}`;
      break;
    }
    if (!candidate) {
      batchNote = `${entry.slug}: ${batchNote}`;
      break;
    }
    candidates.push(candidate);
  }
  if (candidates.length < 2) return noteBatchSkip(first, batchNote || 'fewer than two compatible branches');

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-landing-batch-'));
  const clone = path.join(scratch, 'repo');
  const ids = candidates.map(({ entry }) => entry.id);
  let claimed = false;
  let moved = false;
  try {
    const startedAt = readQueue().find((entry) => entry.id === first.id)?.startedAt ?? new Date().toISOString();
    updateBatch(ids, (entry) => {
      if ((entry.id === first.id && entry.status !== 'running') || (entry.id !== first.id && entry.status !== 'queued')) {
        throw new Error('landing queue changed before the batch started');
      }
      return {
        status: 'running', phase: 'batch', reason: `batch of ${candidates.length}`,
        startedAt: entry.startedAt ?? new Date(Math.max(Date.parse(startedAt), Date.parse(entry.queuedAt ?? startedAt))).toISOString(),
      };
    });
    claimed = true;
    git(['clone', '--shared', '--no-checkout', '--', root, clone]);
    for (const key of ['core.autocrlf', 'core.eol', 'core.safecrlf', 'core.symlinks', 'core.longpaths']) {
      const setting = spawnSync('git', ['config', '--get', key], { cwd: root, encoding: 'utf8', windowsHide: true });
      if (setting.status === 0) git(['config', key, setting.stdout.trim()], clone);
    }
    git(['checkout', '--detach', base], clone);
    const identity = git(['var', 'GIT_COMMITTER_IDENT']);
    const match = /^(.*) <([^<>]+)> \d+ [+-]\d+$/.exec(identity);
    if (!match) throw new Error('cannot determine the Git committer identity');
    git(['config', 'user.name', match[1]], clone);
    git(['config', 'user.email', match[2]], clone);
    for (const candidate of candidates) {
      git(['cherry-pick', ...candidate.commits], clone);
      candidate.batchHead = git(['rev-parse', 'HEAD'], clone);
    }
    for (const relative of [...LINKED_DEPS, '.tools']) {
      linkPath(path.join(root, relative), path.join(clone, relative));
    }
    const head = git(['rev-parse', 'HEAD'], clone);
    const changed = [...new Set(candidates.flatMap((candidate) => candidate.changed))];
    const plan = checksFor(changed);
    updateEntry(first.id, { reason: `batch of ${candidates.length}: ${plan.label}` });
    const tree = git(['rev-parse', 'HEAD^{tree}'], clone);
    await runChecks(first, plan, clone, `batch-${tree}`);

    for (const candidate of candidates) {
      if (git(['rev-parse', 'HEAD'], candidate.cwd) !== candidate.head
        || git(['branch', '--show-current'], candidate.cwd) !== candidate.entry.branch
        || git(['status', '--porcelain'], candidate.cwd)) {
        throw new Error(`${candidate.entry.slug} changed while the batch was checked`);
      }
    }
    if (git(['status', '--porcelain', '--untracked-files=no'], clone)) {
      throw new Error('batch checks modified tracked files');
    }
    if (primaryEditClashes(changed).length) throw new Error('primary checkout has overlapping edits');
    // Copy the verified commits into the shared object store without changing a ref.
    git(['fetch', '--no-write-fetch-head', clone, head]);
    updateBatch(ids, (entry) => {
      const candidate = candidates.find((item) => item.entry.id === entry.id);
      if (!candidate || entry.status !== 'running') {
        throw new Error('landing queue changed while the batch was checked');
      }
      return {
        status: 'running', phase: 'finish', running: [],
        batch: { base, head, sha: candidate.batchHead, ids },
      };
    });
    const result = spawnSync('git', ['update-ref', 'refs/heads/main', head, base], { cwd: root, windowsHide: true });
    if (result.status !== 0) throw new Error('main changed while the batch was checked');
    moved = true;
    const notes = finishLanding(base, head);
    const finishedAt = new Date().toISOString();
    updateBatch(ids, (entry) => ({
      status: 'landed', phase: '', running: [], finishedAt,
      waitSeconds: Math.round((Date.parse(entry.startedAt) - Date.parse(entry.queuedAt ?? entry.at)) / 1000),
      runSeconds: Math.round((Date.parse(finishedAt) - Date.parse(entry.startedAt)) / 1000),
      sha: entry.batch.sha.slice(0, 7), reason: [`batched with ${ids.length - 1} other changes`, ...notes].join('; '),
      batch: undefined,
    }));
    return true;
  } catch (error) {
    if (moved) throw new BatchRecoveryRequired(`batch moved main; recovery is required: ${error.message}`);
    if (claimed) {
      try {
        updateBatch(ids, (entry) => ({
          status: entry.id === first.id ? 'running' : 'queued', phase: '', running: [], batch: undefined,
        }));
      } catch (recoveryError) {
        throw new BatchRecoveryRequired(`batch could not be requeued: ${recoveryError.message}`);
      }
    }
    fs.mkdirSync(logsDir, { recursive: true });
    fs.appendFileSync(path.join(logsDir, `${first.id}.log`), `\nBatch skipped: ${error.message}\n`);
    return false;
  } finally {
    try {
      if (fs.existsSync(clone)) unlinkReparsePoints(clone);
      if (containsReparsePoints(scratch)) throw new Error('a link could not be removed safely');
      fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 1 });
    } catch (error) {
      const message = `land: batch scratch remains at ${scratch}: ${error.message}`;
      console.error(message);
      try {
        fs.appendFileSync(path.join(logsDir, `${first.id}.log`), `\n${message}\n`);
      } catch (logError) {
        console.error(`land: could not log batch scratch cleanup: ${logError.message}`);
      }
    }
  }
}

/** Works through the queue until it is empty. Caller must hold the lock. */
async function drain() {
  failThrows = true;
  try {
    for (;;) {
      const next = readQueue().find((entry) => entry.status === 'queued');
      if (!next) return;
      const startedAt = new Date().toISOString();
      updateEntry(next.id, { status: 'running', startedAt, running: [], steps: {}, phase: 'rebase', flakes: undefined, checkSeconds: undefined, pushSeconds: undefined, teardownSeconds: undefined });
      const timing = (finishedAt) => ({
        finishedAt,
        waitSeconds: Math.round((Date.parse(startedAt) - Date.parse(next.queuedAt ?? next.at)) / 1000),
        runSeconds: Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / 1000),
        running: [],
        phase: '',
      });
      try {
        if (await tryLandBatch(next)) continue;
        const { base, head } = await landOne(next);
        updateEntry(next.id, { phase: 'finish' });
        const notes = finishLanding(base, head);
        updateEntry(next.id, { status: 'landed', reason: notes.join('; '), sha: head.slice(0, 7), ...finishTimes, ...timing(new Date().toISOString()) });
        console.log(`land: ${next.branch} is on main (${head.slice(0, 7)})${notes.length ? ` — ${notes.join('; ')}` : ''}`);
      } catch (error) {
        if (error instanceof BatchRecoveryRequired) throw error;
        const status = error instanceof LandStop ? error.status : 'failed';
        updateEntry(next.id, { status, reason: error.message, ...timing(new Date().toISOString()) });
        console.error(`land: ${next.slug} ${status}: ${error.message}`);
      }
    }
  } finally {
    failThrows = false;
  }
}

/**
 * Puts back entries a worker left `running` when it stopped mid-landing (killed, or its terminal closed). Only the
 * lock holder may run an entry, so once this process holds the lock, any `running` entry has no live worker.
 */
function requeueOrphans() {
  const batches = new Map();
  for (const entry of readQueue()) {
    if (entry.status === 'running' && entry.batch) batches.set(entry.batch.head, entry.batch);
  }
  for (const batch of batches.values()) {
    const main = git(['rev-parse', 'main']);
    const ancestor = spawnSync('git', ['merge-base', '--is-ancestor', batch.head, main], { cwd: root, windowsHide: true });
    const landed = ancestor.status === 0;
    const safeToRetry = main === batch.base;
    const notes = landed ? finishLanding(batch.base, main) : [];
    const finishedAt = new Date().toISOString();
    updateBatch(batch.ids, (entry) => {
      if (!entry.batch || entry.batch.head !== batch.head) throw new Error('inconsistent landing batch journal');
      if (landed) return {
        status: 'landed', phase: '', running: [], finishedAt,
        sha: entry.batch.sha.slice(0, 7), reason: ['recovered completed batch', ...notes].join('; '), batch: undefined,
      };
      return {
        status: safeToRetry ? 'queued' : 'needs-attention', phase: '', running: [], batch: undefined,
        reason: safeToRetry ? 'requeued interrupted batch' : 'main changed during batch recovery; inspect the branch before retrying',
      };
    });
  }
  withQueueLock(() => {
    const entries = readQueue();
    const orphans = entries.filter((entry) => entry.status === 'running');
    if (orphans.length === 0) return;
    for (const entry of orphans) {
      Object.assign(entry, { status: 'queued', reason: 'requeued: the worker landing it stopped', running: [], at: new Date().toISOString() });
      console.log(`land: ${entry.slug} requeued (its worker stopped mid-landing)`);
    }
    writeQueue(entries);
  });
}

function hasLinkedDependencies(destination) {
  try {
    return fs.lstatSync(path.join(destination, 'node_modules')).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Replaces a worktree's linked node_modules with its own install. The links are removed first and never followed:
 * `npm install` through a link would rewrite the primary checkout's node_modules.
 */
function installDeps(argv) {
  const slug = slugOf(argv);
  const destination = worktreePathOf(slug);
  if (!fs.existsSync(destination)) fail(`no worktree at ${toPosix(path.relative(root, destination))}`);
  let unlinked = 0;
  for (const relative of LINKED_DEPS) {
    const link = path.join(destination, relative);
    try {
      if (!fs.lstatSync(link).isSymbolicLink()) continue;
    } catch {
      continue;
    }
    try {
      fs.unlinkSync(link);
    } catch {
      fs.rmdirSync(link); // a Windows junction needs rmdir, never a recursive delete
    }
    unlinked += 1;
  }
  console.log(`worktree: unlinked ${unlinked} node_modules link${unlinked === 1 ? '' : 's'}; npm install in ${slug}`);
  const result = spawnSync(isWindows ? 'npm.cmd' : 'npm', ['install'], { cwd: destination, stdio: 'inherit', shell: isWindows });
  if (result.status !== 0) fail('npm install failed');
  const changed = git(['status', '--porcelain'], destination);
  if (changed) console.log(`worktree: npm install changed files in ${slug}; commit them (usually package-lock.json) before landing:\n${changed}`);
}

/** Becomes the worker if nobody else is, and keeps going while queued entries remain. */
async function work() {
  while (acquireLock()) {
    try {
      requeueOrphans();
      await drain();
    } finally {
      releaseLock();
    }
    // Something may have been queued after drain() saw an empty queue but before the lock was released.
    if (!readQueue().some((entry) => entry.status === 'queued')) return;
  }
}

/** Whether a live process holds the landing lock. */
function workerAlive() {
  try {
    const holder = Number(fs.readFileSync(path.join(lockDir, 'pid'), 'utf8'));
    return holder > 0 && pidAlive(holder);
  } catch {
    // A lock directory with no pid is a worker still starting.
    try {
      return Date.now() - fs.statSync(lockDir).mtimeMs < 10_000;
    } catch {
      return false;
    }
  }
}

/**
 * Starts a detached worker when work is waiting and nobody is working. The worker is its own process, so closing the
 * session that queued a branch (or a machine restart that a later call recovers from) cannot strand the queue.
 * Spawns at most once per 15 s, since a new worker needs a moment before it holds the lock.
 */
function ensureWorker() {
  const waiting = readQueue().some((entry) => entry.status === 'queued' || entry.status === 'running');
  if (!waiting || workerAlive()) return false;
  const marker = path.join(worktrees, 'worker-spawned');
  try {
    if (Date.now() - fs.statSync(marker).mtimeMs < 15_000) return false;
  } catch {
    // never spawned
  }
  fs.writeFileSync(marker, new Date().toISOString());
  const worker = spawn(process.execPath, [path.join(root, 'scripts', 'worktree.mjs'), 'work'], {
    cwd: root,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  worker.unref();
  return true;
}

/**
 * Queues a landing and makes sure a detached worker exists. Returns at once, or with --wait polls until this branch
 * reaches a final status (exit code 1 unless it landed).
 */
async function land(argv) {
  const slug = slugOf(argv);
  const wait = argv.includes('--wait');
  const destination = worktreePathOf(slug);
  if (!fs.existsSync(destination)) fail(`no worktree at ${toPosix(path.relative(root, destination))}`);

  const entry = enqueue(slug);
  const line = readQueue().filter((item) => item.status === 'queued');
  const position = line.findIndex((item) => item.id === entry.id) + 1;
  console.log(position > 0 ? `land: ${slug} queued (position ${position})` : `land: ${slug} is already in the queue`);
  ensureWorker();

  if (!wait) {
    console.log('land: a background worker lands the queue; check progress with: node scripts/worktree.mjs land-status');
    return;
  }
  let shown = '';
  for (;;) {
    const current = readQueue().find((item) => item.id === entry.id);
    if (current && TERMINAL.has(current.status)) {
      console.log(`land: ${slug} ${current.status}${current.runSeconds !== undefined ? ` in ${formatSeconds(current.runSeconds)} (waited ${formatSeconds(current.waitSeconds)})` : ''}${current.reason ? ` — ${current.reason}` : ''}${flakesOf(current)}`);
      if (current.status !== 'landed') process.exitCode = 1;
      return;
    }
    const now = current ? progressOf(current) : '';
    // The elapsed time changes every poll; print only when the phase or the running steps change.
    const key = current ? `${current.status}|${current.phase}|${(current.running ?? []).join(',')}|${Object.keys(current.steps ?? {}).length}` : '';
    if (now && key !== shown) {
      console.log(`land: ${slug} ${now}`);
      shown = key;
    }
    ensureWorker();
    await delay(3000);
  }
}

function formatSeconds(seconds) {
  if (seconds === undefined) return '-';
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m${String(Math.round(seconds % 60)).padStart(2, '0')}s` : `${seconds}s`;
}

/** What a queued or running entry is doing now. */
function progressOf(entry) {
  if (entry.status === 'queued') return 'waiting in the queue';
  if (entry.status !== 'running') return '';
  if (entry.phase !== 'checks') return entry.phase === 'finish' ? 'finishing (sync)' : 'rebasing';
  const since = entry.runningSince ? `, ${formatSeconds(Math.round((Date.now() - Date.parse(entry.runningSince)) / 1000))}` : '';
  const done = Object.entries(entry.steps ?? {}).filter(([, seconds]) => seconds !== undefined).map(([name, seconds]) => `${name} ${seconds}s`);
  return `running ${entry.running?.length ? entry.running.join(' + ') : 'checks'}${since}${done.length ? ` (done: ${done.join(', ')})` : ''}`;
}

/** The tests that failed and then passed on the retry: flaky, and to be fixed. */
function flakesOf(entry) {
  return entry.flakes?.length ? `  flaky (passed on retry): ${entry.flakes.join(', ')}` : '';
}

/** Where a finished entry's run time went: checks, push, cleanup, and the rest (rebase, compare-and-swap, sync). */
function breakdownOf(entry) {
  if (entry.runSeconds === undefined || entry.checkSeconds === undefined) return '';
  const rest = Math.max(0, Math.round(entry.runSeconds - entry.checkSeconds - (entry.pushSeconds ?? 0) - (entry.teardownSeconds ?? 0)));
  const cleanup = entry.teardownSeconds === undefined ? '' : `, cleanup ${formatSeconds(entry.teardownSeconds)}`;
  return ` [checks ${formatSeconds(entry.checkSeconds)}, push ${formatSeconds(entry.pushSeconds)}${cleanup}, other ${formatSeconds(rest)}]`;
}

function landStatus() {
  const entries = readQueue().slice(-20);
  if (entries.length === 0) {
    console.log('landing queue is empty');
    return;
  }
  for (const entry of entries) {
    const timed = entry.runSeconds !== undefined ? `  wait ${formatSeconds(entry.waitSeconds)} run ${formatSeconds(entry.runSeconds)}${breakdownOf(entry)}` : '';
    const detail = TERMINAL.has(entry.status) ? entry.reason : progressOf(entry) || entry.reason;
    console.log(`  ${entry.status.padEnd(16)} ${entry.slug.padEnd(28)} ${entry.at}${timed}${detail ? `  ${detail}` : ''}${flakesOf(entry)}`);
  }
  const revived = ensureWorker();
  console.log(workerAlive() ? `  worker: running${revived ? ' (restarted)' : ''}` : '  worker: idle');
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'add') add(rest);
else if (command === 'list') list();
else if (command === 'ports') portsFor(rest);
else if (command === 'remove') remove(rest);
else if (command === 'land') await land(rest);
else if (command === 'land-status') landStatus();
else if (command === 'push') pushCommand();
else if (command === 'work') await work();
else if (command === 'install') installDeps(rest);
else {
  console.error('usage: node scripts/worktree.mjs add|list|ports|remove <slug> [--install] [--force] [--base <ref>]\n       node scripts/worktree.mjs land <slug> [--wait]   |   land-status   |   install <slug>   |   push (only when the user asks)');
  process.exit(1);
}
