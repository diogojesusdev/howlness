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
import { execFileSync, spawnSync } from 'node:child_process';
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

function fail(message) {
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
  git(['worktree', 'add', '-b', branch, destination, base]);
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

/** Unregisters the worktree, deletes its branch and frees its ports. */
function teardown(slug, force) {
  const destination = worktreePathOf(slug);
  if (!fs.existsSync(destination)) fail(`no worktree at ${toPosix(path.relative(root, destination))}`);
  if (!force) {
    const dirty = git(['status', '--porcelain'], destination);
    if (dirty) {
      console.error(dirty);
      fail(`refusing to remove ${slug}: it has uncommitted changes (commit, or pass --force)`);
    }
  }
  // Junctioned node_modules make a plain recursive delete fail on Windows.
  if (isWindows) {
    for (const relative of [...LINKED_DEPS, '.tools']) {
      const link = path.join(destination, relative);
      try {
        if (fs.lstatSync(link).isSymbolicLink()) fs.rmSync(link, { recursive: false, force: true });
      } catch {
        // not present
      }
    }
  }
  git(['worktree', 'remove', ...(force ? ['--force'] : []), destination]);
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
}

/**
 * Lands a session branch on main without a pull request, within the limits that
 * make that safe: rebase onto the current main, prove the rebased tree is green,
 * then fast-forward. Anything it cannot prove, it refuses.
 */
function land(argv) {
  const slug = slugOf(argv);
  const skipVerify = argv.includes('--no-verify');
  const destination = worktreePathOf(slug);
  const branch = branchOf(slug);

  if (!fs.existsSync(destination)) fail(`no worktree at ${toPosix(path.relative(root, destination))}`);
  const current = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (current !== 'main') fail(`primary checkout is on "${current}", not main; switch it to main first`);
  const primaryDirty = git(['status', '--porcelain']);
  if (primaryDirty) {
    console.error(primaryDirty);
    fail('primary checkout has uncommitted changes; a session must never land over another session\'s work');
  }
  const worktreeDirty = git(['status', '--porcelain'], destination);
  if (worktreeDirty) {
    console.error(worktreeDirty);
    fail(`${slug} has uncommitted changes; commit them before landing`);
  }

  console.log(`land: rebasing ${branch} onto main`);
  const rebase = spawnSync('git', ['rebase', 'main'], { cwd: destination, stdio: 'inherit' });
  if (rebase.status !== 0) fail('rebase stopped (conflict); resolve it in the worktree, then run land again');

  if (skipVerify) {
    console.log('land: skipping verification (--no-verify)');
  } else {
    console.log('land: verifying the rebased tree (npm run verify)');
    const verify = spawnSync(isWindows ? 'npm.cmd' : 'npm', ['run', 'verify'], {
      cwd: destination,
      stdio: 'inherit',
      shell: isWindows,
    });
    if (verify.status !== 0) fail('verification failed on the rebased tree; main stays untouched');
  }

  console.log('land: fast-forwarding main');
  const merge = spawnSync('git', ['merge', '--ff-only', branch], { cwd: root, stdio: 'inherit' });
  if (merge.status !== 0) fail('main could not fast-forward; land again from a fresh rebase');

  if (git(['remote']).split('\n').includes('origin')) {
    console.log('land: pushing main to origin');
    const push = spawnSync('git', ['push', 'origin', 'main'], { cwd: root, stdio: 'inherit' });
    if (push.status !== 0) fail('main advanced locally but the push failed; push it yourself');
  }

  teardown(slug, true);
  console.log(`land: ${branch} is on main (${git(['rev-parse', '--short', 'HEAD'])})`);
}

const [command, ...rest] = process.argv.slice(2);
if (command === 'add') add(rest);
else if (command === 'list') list();
else if (command === 'ports') portsFor(rest);
else if (command === 'remove') remove(rest);
else if (command === 'land') land(rest);
else {
  console.error('usage: node scripts/worktree.mjs add|list|ports|land|remove <slug> [--install] [--force] [--no-verify] [--base <ref>]');
  process.exit(1);
}
