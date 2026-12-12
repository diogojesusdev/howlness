import fs from 'node:fs';
import path from 'node:path';

/**
 * Pure helpers for `scripts/package-npm.mjs`, the build of the `howlness-app` payload (docs/DISTRIBUTION.md).
 * Kept apart from the script so a test can check the shape of the package without building one.
 */

export const PAYLOAD_NAME = 'howlness-app';
export const COPILOT_PAYLOAD_NAME = 'howlness-app-copilot';
export const REPOSITORY_URL = 'git+https://github.com/diogojesusdev/howlness.git';
export const EDITIONS = ['full', 'copilot'];
/** The Copilot-only edition leaves out the PI packages (the OpenRouter backend), which are most of the install. */
const PI_SCOPE = '@earendil-works/';

export const payloadName = (edition = 'full') => (edition === 'copilot' ? COPILOT_PAYLOAD_NAME : PAYLOAD_NAME);
/** The oldest launcher that can run this payload; the launcher refuses a payload that asks for a newer one. */
export const MIN_LAUNCHER = '0.1.0';
/** The Copilot-only edition needs the launcher that knows editions (`--copilot-only`). */
export const MIN_LAUNCHER_COPILOT = '0.2.0';
/** Top-level entries of the published package, and nothing else. */
export const PAYLOAD_ENTRIES = ['package.json', 'npm-shrinkwrap.json', 'dist', 'dist-electron', 'engine', 'build'];

export function isVersion(text) {
  return /^\d+\.\d+\.\d+$/.test(String(text));
}

/** Production dependencies of the payload: the engine's, minus workspace packages (those are bundled into main.mjs). */
export function payloadDependencies(engineDependencies, edition = 'full') {
  return Object.fromEntries(Object.entries(engineDependencies).filter(([name]) => {
    if (name.startsWith('@howlness/')) return false;
    return !(edition === 'copilot' && name.startsWith(PI_SCOPE));
  }));
}

export function buildPackageJson({ version, electron, dependencies, edition = 'full' }) {
  if (!EDITIONS.includes(edition)) throw new Error(`unknown edition: ${edition}`);
  if (!isVersion(version)) throw new Error(`not a version: ${version}`);
  if (!isVersion(electron)) throw new Error(`the Electron version must be exact (x.y.z), got ${electron}`);
  return {
    name: payloadName(edition),
    version,
    description: `howlness application payload${edition === 'copilot' ? ' (GitHub Copilot CLI only)' : ''}, installed and updated by the howlness launcher`,
    private: false,
    // npm checks a provenance-signed publish against this: it must name the repository the workflow ran in.
    repository: { type: 'git', url: REPOSITORY_URL },
    main: 'dist-electron/main.cjs',
    howlness: { electron, minLauncher: edition === 'copilot' ? MIN_LAUNCHER_COPILOT : MIN_LAUNCHER, ...(edition === 'copilot' ? { edition } : {}) },
    dependencies,
    files: PAYLOAD_ENTRIES.filter((entry) => entry !== 'package.json' && entry !== 'npm-shrinkwrap.json'),
  };
}

/** Every file below a folder, as forward-slash paths relative to it. */
export function listFiles(dir, base = dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...listFiles(full, base));
    else found.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return found.sort();
}

const REQUIRED_FILES = [
  'package.json',
  'npm-shrinkwrap.json',
  'dist/index.html',
  'dist-electron/main.cjs',
  'dist-electron/preload.cjs',
  'engine/main.mjs',
  'build/icon.ico',
  'build/icon.png',
];
const FORBIDDEN = [/\.map$/, /\.test\.[cm]?[jt]s$/, /(^|\/)node_modules\//, /(^|\/)src\//, /\.(ts|svelte)$/, /(^|\/)\.(worktrees|e2e-runs|dev-data)\//];

/** Problems with the shape of a built payload folder (an empty list means it is fine). */
export function payloadProblems(dir, edition = 'full') {
  const problems = [];
  for (const entry of fs.readdirSync(dir)) {
    if (!PAYLOAD_ENTRIES.includes(entry)) problems.push(`unexpected top-level entry: ${entry}`);
  }
  const files = listFiles(dir);
  for (const required of REQUIRED_FILES) {
    if (!files.includes(required)) problems.push(`missing: ${required}`);
  }
  for (const file of files) {
    if (FORBIDDEN.some((pattern) => pattern.test(file))) problems.push(`must not ship: ${file}`);
  }
  const pkgFile = path.join(dir, 'package.json');
  if (fs.existsSync(pkgFile)) {
    const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
    const names = Object.keys(pkg.dependencies ?? {});
    if (pkg.name !== payloadName(edition)) problems.push(`package name is ${pkg.name}`);
    if (edition === 'copilot') {
      if (pkg.howlness?.edition !== 'copilot') problems.push('howlness.edition is not copilot');
      if (names.some((name) => name.startsWith(PI_SCOPE))) problems.push('the Copilot-only edition depends on the PI packages');
    } else if (pkg.howlness?.edition) problems.push('the full edition must not name an edition');
    if (names.some((name) => name.startsWith('@howlness/'))) problems.push('depends on a workspace package');
    if (names.includes('electron')) problems.push('depends on electron (the launcher installs it separately)');
    if (pkg.devDependencies) problems.push('has devDependencies');
    if (pkg.scripts && Object.keys(pkg.scripts).length > 0) problems.push('has scripts');
    if (!isVersion(pkg.howlness?.electron)) problems.push('howlness.electron is missing or not exact');
  }
  return problems;
}

const INSTALL_HOOKS = ['preinstall', 'install', 'postinstall'];

/**
 * Packages in an installed node_modules tree that run code when installed. `allowed` names the ones we have reviewed;
 * the launcher never runs install scripts (`--ignore-scripts`), so an allowed one is simply skipped, not executed.
 */
export function installScriptPackages(nodeModules, allowed = []) {
  const found = [];
  const visit = (dir, prefix) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      if (entry.name.startsWith('@')) {
        visit(path.join(dir, entry.name), `${entry.name}/`);
        continue;
      }
      const pkgDir = path.join(dir, entry.name);
      const pkgFile = path.join(pkgDir, 'package.json');
      if (fs.existsSync(pkgFile)) {
        let pkg = {};
        try {
          pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
        } catch {
          // an unreadable package.json is not an install script
        }
        const name = `${prefix}${entry.name}`;
        const hooks = INSTALL_HOOKS.filter((hook) => typeof pkg.scripts?.[hook] === 'string');
        // npm also runs node-gyp rebuild for a package with binding.gyp and no install script.
        if (fs.existsSync(path.join(pkgDir, 'binding.gyp')) && !hooks.includes('install')) hooks.push('install (binding.gyp)');
        if (hooks.length > 0 && !allowed.includes(name)) found.push({ name, hooks });
      }
      visit(path.join(pkgDir, 'node_modules'), '');
    }
  };
  visit(nodeModules, '');
  return found;
}

export function directorySize(dir) {
  let total = 0;
  for (const file of listFiles(dir)) total += fs.statSync(path.join(dir, file)).size;
  return total;
}

export function formatSize(bytes) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}
