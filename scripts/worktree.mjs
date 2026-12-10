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
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const worktrees = path.join(root, '.worktrees');
const portsFile = path.join(worktrees, 'ports.json');

const LINKED_DEPS = ['node_modules', 'apps/engine/node_modules', 'apps/desktop/node_modules', 'packages/protocol/node_modules'];
const NODE_BIN = path.join(root, '.tools', 'node', 'node.exe');

const isWindows = process.platform === 'win32';
const toPosix = (value) => value.split(path.sep).join('/');

function git(args, cwd = root) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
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

  if (install) {
    console.log('worktree: npm install (full isolation)');
    const result = spawnSync(isWindows ? 'npm.cmd' : 'npm', ['install'], { cwd: destination, stdio: 'inherit', shell: isWindows });
    if (result.status !== 0) fail('npm install failed; the worktree is still registered');
  } else {
    if (!fs.existsSync(NODE_BIN)) {
      console.log('worktree: warning: .tools/node/node.exe not found; set HOWLNESS_NODE to a Node 22.19+ binary');
    } else {
      linkPath(path.join(root, '.tools'), path.join(destination, '.tools'));
    }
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
 * See agents-todo/landing-queue/plan.md.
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

function updateEntry(id, patch) {
  const entries = readQueue();
  const entry = entries.find((item) => item.id === id);
  if (!entry) return;
  Object.assign(entry, patch, { at: new Date().toISOString() });
  writeQueue(entries);
}

/** Adds the branch to the queue unless it is already waiting or running. */
function enqueue(slug) {
  const entries = readQueue();
  const open = entries.find((entry) => entry.slug === slug && (entry.status === 'queued' || entry.status === 'running'));
  if (open) return open;
  const entry = {
    id: `${slug}-${Date.now()}`,
    slug,
    branch: branchOf(slug),
    status: 'queued',
    reason: '',
    at: new Date().toISOString(),
  };
  entries.push(entry);
  writeQueue(entries);
  return entry;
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

/** Which checks a set of changed paths needs. Anything shared or unknown gets the full verify. */
function checksFor(changed) {
  const scopes = new Set(
    changed.map((file) => {
      if (file.startsWith('docs/') || /\.md$/i.test(file)) return 'docs';
      if (file.startsWith('apps/desktop/')) return 'desktop';
      if (file.startsWith('apps/engine/')) return 'engine';
      return 'shared';
    }),
  );
  scopes.delete('docs');
  if (scopes.size === 0) return { label: 'no checks (docs only)', steps: [] };
  if (scopes.has('shared') || scopes.size > 1) return { label: 'full verify', steps: [['run', 'verify']] };
  if (scopes.has('desktop')) {
    return { label: 'desktop checks', steps: [['run', 'check', '-w', '@howlness/desktop'], ['run', 'test:unit']] };
  }
  return { label: 'engine checks', steps: [['run', 'typecheck'], ['run', 'test:unit'], ['run', 'test:integration']] };
}

/** Runs one npm check, logs it, and retries once when the failure is the Windows EPERM rename flake. */
function runStep(id, args, cwd) {
  fs.mkdirSync(logsDir, { recursive: true });
  const log = path.join(logsDir, `${id}.log`);
  const label = `npm ${args.join(' ')}`;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const result = spawnSync(isWindows ? 'npm.cmd' : 'npm', args, {
      cwd,
      encoding: 'utf8',
      shell: isWindows,
      maxBuffer: 256 * 1024 * 1024,
    });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    fs.appendFileSync(log, `\n### ${label} (attempt ${attempt}, exit ${result.status})\n${output}`);
    if (result.status === 0) return;
    if (attempt === 1 && /EPERM/.test(output)) continue;
    throw new LandStop('failed', `${label} failed; log: ${toPosix(path.relative(root, log))}`);
  }
}

/**
 * Rebases one branch on main, runs its checks, and moves main with a compare-and-swap,
 * so a main that moved during the checks is caught instead of silently overwritten.
 */
function landOne(entry) {
  const { slug, id } = entry;
  const destination = worktreePathOf(slug);
  const rel = toPosix(path.relative(root, destination));
  if (!fs.existsSync(destination)) throw new LandStop('failed', `no worktree at ${rel}`);
  if (git(['status', '--porcelain'], destination)) {
    throw new LandStop('failed', `${slug} has uncommitted changes; commit them before landing`);
  }

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const base = git(['rev-parse', 'main']);
    const rebase = spawnSync('git', ['rebase', 'main'], { cwd: destination, encoding: 'utf8' });
    if (rebase.status !== 0) {
      const why = `${rebase.stderr ?? ''}${rebase.stdout ?? ''}`.split('\n').find((line) => /CONFLICT|error|fatal/i.test(line)) ?? '';
      spawnSync('git', ['rebase', '--abort'], { cwd: destination });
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
    for (const args of plan.steps) runStep(id, args, destination);

    const head = git(['rev-parse', 'HEAD'], destination);
    // The primary checkout is synced to the new main afterwards. Refuse now if it has edits to the same files,
    // so the sync can never half-apply.
    if (git(['rev-parse', '--abbrev-ref', 'HEAD']) === 'main') {
      const edited = new Set(git(['diff', '--name-only', 'HEAD']).split('\n').filter(Boolean));
      const clash = changed.filter((file) => edited.has(file));
      if (clash.length > 0) {
        throw new LandStop('needs-attention', `primary checkout has local edits to ${clash.join(', ')}; commit or revert them, then land ${slug} again`);
      }
    }
    const moved = spawnSync('git', ['update-ref', 'refs/heads/main', head, base], { cwd: root, encoding: 'utf8' });
    if (moved.status === 0) return { base, head };
    // main moved during the checks: rebase again on the new main and re-run them.
  }
  throw new LandStop('failed', 'main kept moving during verification; land it again');
}

/** After main has moved: sync the primary checkout, push, and tear down. Never throws. */
function finishLanding(slug, base, head) {
  const notes = [];
  try {
    if (git(['rev-parse', '--abbrev-ref', 'HEAD']) === 'main') {
      const sync = spawnSync('git', ['read-tree', '-m', '-u', base, head], { cwd: root, encoding: 'utf8' });
      if (sync.status !== 0) {
        const reason = `${sync.stderr ?? ''}`.trim().split('\n')[0] || `exit ${sync.status}`;
        notes.push(`primary checkout not updated (${reason}); run git read-tree -m -u ${base.slice(0, 7)} ${head.slice(0, 7)} once it is clean`);
      }
    } else {
      notes.push('primary checkout is not on main, so it was not updated');
    }
  } catch (error) {
    notes.push(`primary checkout not updated: ${error.message}`);
  }
  try {
    if (git(['remote'], root).split('\n').includes('origin')) {
      const push = spawnSync('git', ['push', 'origin', 'main'], { cwd: root, encoding: 'utf8' });
      if (push.status !== 0) notes.push('landed locally, but the push to origin failed; push main yourself');
    }
  } catch (error) {
    notes.push(`push skipped: ${error.message}`);
  }
  try {
    teardown(slug, true);
  } catch (error) {
    notes.push(`landed, but cleanup failed: ${error.message}`);
  }
  return notes;
}

/** Works through the queue until it is empty. Caller must hold the lock. */
function drain() {
  failThrows = true;
  try {
    for (;;) {
      const next = readQueue().find((entry) => entry.status === 'queued');
      if (!next) return;
      updateEntry(next.id, { status: 'running' });
      try {
        const { base, head } = landOne(next);
        const notes = finishLanding(next.slug, base, head);
        updateEntry(next.id, { status: 'landed', reason: notes.join('; '), sha: head.slice(0, 7) });
        console.log(`land: ${next.branch} is on main (${head.slice(0, 7)})${notes.length ? ` — ${notes.join('; ')}` : ''}`);
      } catch (error) {
        const status = error instanceof LandStop ? error.status : 'failed';
        updateEntry(next.id, { status, reason: error.message });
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
  const entries = readQueue();
  const orphans = entries.filter((entry) => entry.status === 'running');
  if (orphans.length === 0) return;
  for (const entry of orphans) {
    Object.assign(entry, { status: 'queued', reason: 'requeued: the worker landing it stopped', at: new Date().toISOString() });
    console.log(`land: ${entry.slug} requeued (its worker stopped mid-landing)`);
  }
  writeQueue(entries);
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
function work() {
  while (acquireLock()) {
    try {
      requeueOrphans();
      drain();
    } finally {
      releaseLock();
    }
    // Something may have been queued after drain() saw an empty queue but before the lock was released.
    if (!readQueue().some((entry) => entry.status === 'queued')) return;
  }
}

/**
 * Queues a landing. Returns at once unless --wait is given, in which case it works or waits
 * until this branch reaches a final status.
 */
function land(argv) {
  const slug = slugOf(argv);
  const wait = argv.includes('--wait');
  const destination = worktreePathOf(slug);
  if (!fs.existsSync(destination)) fail(`no worktree at ${toPosix(path.relative(root, destination))}`);

  const entry = enqueue(slug);
  const line = readQueue().filter((item) => item.status === 'queued');
  const position = line.findIndex((item) => item.id === entry.id) + 1;
  console.log(position > 0 ? `land: ${slug} queued (position ${position})` : `land: ${slug} is already in the queue`);

  if (!wait) {
    // A detached worker lands the queue while this session carries on. It exits at once if one already runs.
    const worker = spawn(process.execPath, [fileURLToPath(import.meta.url), 'work'], {
      cwd: root,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    worker.unref();
    console.log(`land: worker started; check progress with: node scripts/worktree.mjs land-status`);
    return;
  }
  for (;;) {
    work();
    const current = readQueue().find((item) => item.id === entry.id);
    if (current && TERMINAL.has(current.status)) {
      finishReport(current);
      return;
    }
    sleep(2000);
  }
}

/** The worker already printed the outcome; a waiting caller only needs the exit code. */
function finishReport(entry) {
  if (entry.status !== 'landed') process.exitCode = 1;
}

function landStatus() {
  const entries = readQueue().slice(-20);
  if (entries.length === 0) {
    console.log('landing queue is empty');
    return;
  }
  for (const entry of entries) {
    const reason = entry.reason ? `  ${entry.reason}` : '';
    console.log(`  ${entry.status.padEnd(16)} ${entry.slug.padEnd(28)} ${entry.at}${reason}`);
  }
  console.log(fs.existsSync(lockDir) ? '  worker: running' : '  worker: idle');
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'add') add(rest);
else if (command === 'list') list();
else if (command === 'ports') portsFor(rest);
else if (command === 'remove') remove(rest);
else if (command === 'land') land(rest);
else if (command === 'land-status') landStatus();
else if (command === 'work') work();
else if (command === 'install') installDeps(rest);
else {
  console.error('usage: node scripts/worktree.mjs add|list|ports|remove <slug> [--install] [--force] [--base <ref>]\n       node scripts/worktree.mjs land <slug> [--wait]   |   land-status   |   install <slug>');
  process.exit(1);
}
