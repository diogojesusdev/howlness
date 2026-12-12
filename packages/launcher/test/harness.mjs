import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findNpmCli } from '../lib/npm.mjs';
import { run } from '../lib/proc.mjs';

/**
 * Test rig: a local HTTP server that speaks enough of the npm registry protocol, tiny packages packed with `npm pack`,
 * and a fake `electron` whose "binary" is a copy of node, so the launcher runs end to end without the network.
 */
const roots = [];
export function tempDir(label = 'howl-launcher-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), label));
  roots.push(dir);
  return dir;
}
export function cleanup() {
  for (const dir of roots.splice(0)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

const packed = new Map();
const packRoot = () => {
  packRoot.dir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'howl-launcher-packs-'));
  return packRoot.dir;
};
export function cleanupPacks() {
  if (packRoot.dir) fs.rmSync(packRoot.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

async function pack(key, files) {
  if (packed.has(key)) return packed.get(key);
  const src = path.join(packRoot(), `src-${packed.size}`);
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(src, name)), { recursive: true });
    fs.writeFileSync(path.join(src, name), text);
  }
  const dest = path.join(packRoot(), `out-${packed.size}`);
  fs.mkdirSync(dest, { recursive: true });
  const cli = findNpmCli(process.execPath);
  if (!cli) throw new Error('the tests need the npm that ships next to node');
  const result = await run(process.execPath, [cli, 'pack', '--pack-destination', dest, '--loglevel=error'], { cwd: src, timeoutMs: 60_000 });
  if (result.code !== 0) throw new Error(`npm pack failed: ${result.stderr}`);
  const file = path.join(dest, fs.readdirSync(dest)[0]);
  const bytes = fs.readFileSync(file);
  const entry = {
    bytes,
    shasum: createHash('sha1').update(bytes).digest('hex'),
    integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
    manifest: JSON.parse(files['package.json']),
  };
  packed.set(key, entry);
  return entry;
}

/** What the fake howlness-app does when the launcher runs it: `checkBoot` / `start` are 'ok' or 'fail' / 'crash'. */
export function payloadFiles(version, { checkBoot = 'ok', start = 'ok', minLauncher = '0.1.0', electron = '1.0.0', edition = null } = {}) {
  const name = edition === 'copilot' ? 'howlness-app-copilot' : 'howlness-app';
  return {
    'package.json': JSON.stringify({ name, version, main: 'main.cjs', howlness: { electron, minLauncher, ...(edition ? { edition } : {}) } }),
    'main.cjs': `const fs = require('fs');
const log = (line) => { if (process.env.HOWLNESS_TEST_LOG) fs.appendFileSync(process.env.HOWLNESS_TEST_LOG, line + '\\n'); };
if (process.argv.includes('--check-boot')) { log('check-boot ${version}'); process.exit(${JSON.stringify(checkBoot)} === 'fail' ? 1 : 0); }
log('start ${version}${edition ? ' ' + edition : ''} launcher=' + (process.env.HOWLNESS_LAUNCHER ? 'yes' : 'no'));
process.exit(${JSON.stringify(start)} === 'crash' ? 1 : 0);
`,
  };
}

export function electronFiles(version = '1.0.0') {
  return {
    'package.json': JSON.stringify({ name: 'electron', version, main: 'index.js' }),
    'index.js': 'module.exports = "electron";\n',
    'install.js': `const fs = require('fs');
const path = require('path');
const dist = path.join(__dirname, 'dist');
fs.mkdirSync(dist, { recursive: true });
const name = process.platform === 'win32' ? 'electron.exe' : 'electron';
try { fs.linkSync(process.execPath, path.join(dist, name)); } catch { fs.copyFileSync(process.execPath, path.join(dist, name)); }
fs.writeFileSync(path.join(__dirname, 'path.txt'), name);
`,
  };
}

/** A registry on a free local port. `publish` adds a version; the first published version of a name is its `latest`. */
export async function startRegistry() {
  const packages = new Map();
  let origin = '';
  const server = createServer((request, response) => {
    const url = new URL(request.url, origin);
    const tarball = /^\/([^/]+)\/-\/(.+)\.tgz$/.exec(url.pathname);
    if (tarball) {
      const entry = packages.get(tarball[1])?.versions.get(tarball[2].slice(tarball[1].length + 1));
      if (!entry) return void response.writeHead(404).end();
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': entry.bytes.length });
      return void response.end(entry.bytes);
    }
    const name = decodeURIComponent(url.pathname.slice(1));
    const pkg = packages.get(name);
    if (!pkg) return void response.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not found"}');
    const versions = {};
    for (const [version, entry] of pkg.versions) {
      versions[version] = { ...entry.manifest, _id: `${name}@${version}`, dist: { tarball: `${origin}/${name}/-/${name}-${version}.tgz`, shasum: entry.shasum, integrity: entry.integrity } };
    }
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ _id: name, name, 'dist-tags': Object.fromEntries(pkg.tags), versions }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  return {
    url: origin,
    async publish(name, version, files, { tag = 'latest' } = {}) {
      const entry = await pack(`${name}@${version}:${JSON.stringify(files)}`, files);
      const pkg = packages.get(name) ?? { versions: new Map(), tags: new Map() };
      pkg.versions.set(version, entry);
      pkg.tags.set(tag, version);
      packages.set(name, pkg);
    },
    unpublish(name, version) {
      const pkg = packages.get(name);
      pkg?.versions.delete(version);
      if (pkg?.versions.size) pkg.tags.set('latest', [...pkg.versions.keys()].at(-1));
    },
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections?.(); }),
  };
}

/** The environment a launcher run gets: its own home, no background updater, a private npm cache and config. */
export function testEnv(registry, extra = {}) {
  const root = tempDir();
  const npmrc = path.join(root, 'npmrc');
  fs.writeFileSync(npmrc, '');
  return {
    ...process.env,
    HOWLNESS_HOME: path.join(root, 'home'),
    HOWLNESS_USER_DATA: path.join(root, 'userdata'),
    HOWLNESS_START_MENU: path.join(root, 'startmenu'),
    HOWLNESS_REGISTRY: registry,
    HOWLNESS_TEST_LOG: path.join(root, 'app.log'),
    HOWLNESS_NO_BACKGROUND_UPDATE: '1',
    HOWLNESS_WATCH_MS: '10000',
    HOWLNESS_BOOT_CHECK_MS: '30000',
    // One cache for the whole run: tarballs are keyed by content, so versions cannot mix, and later installs skip the fetch.
    npm_config_cache: path.join(packRoot(), 'npm-cache'),
    npm_config_userconfig: npmrc,
    npm_config_update_notifier: 'false',
    ...extra,
  };
}

export const appLog = (env) => (fs.existsSync(env.HOWLNESS_TEST_LOG) ? fs.readFileSync(env.HOWLNESS_TEST_LOG, 'utf8').split('\n').filter(Boolean) : []);
export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
