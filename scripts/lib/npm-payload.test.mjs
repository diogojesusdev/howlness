import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { buildPackageJson, installScriptPackages, payloadDependencies, payloadName, payloadProblems } from './npm-payload.mjs';

const dirs = [];
function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-payload-'));
  dirs.push(dir);
  return dir;
}
function write(dir, file, text = 'x') {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const GOOD = ['dist/index.html', 'dist-electron/main.cjs', 'dist-electron/preload.cjs', 'engine/main.mjs', 'build/icon.ico', 'build/icon.png', 'npm-shrinkwrap.json'];
function goodPayload(mutate = (pkg) => pkg) {
  const dir = tmp();
  for (const file of GOOD) write(dir, file);
  write(dir, 'package.json', JSON.stringify(mutate(buildPackageJson({ version: '1.2.3', electron: '45.7.0', dependencies: { ws: '^8.0.0' } }))));
  return dir;
}

describe('Copilot-only edition', () => {
  const deps = { ws: '^8', '@earendil-works/pi-coding-agent': '1.8.0', '@earendil-works/pi-mcp': '1.8.0', '@howlness/protocol': '*' };

  it('is its own package without the PI packages, and says so in its package.json', () => {
    assert.deepEqual(payloadDependencies(deps, 'copilot'), { ws: '^8' });
    assert.deepEqual(Object.keys(payloadDependencies(deps)), ['ws', '@earendil-works/pi-coding-agent', '@earendil-works/pi-mcp']);
    const pkg = buildPackageJson({ version: '1.2.3', electron: '45.7.0', dependencies: payloadDependencies(deps, 'copilot'), edition: 'copilot' });
    assert.equal(pkg.name, 'howlness-app-copilot');
    assert.equal(pkg.howlness.edition, 'copilot');
    assert.equal(payloadName('full'), 'howlness-app');
    assert.equal(buildPackageJson({ version: '1.2.3', electron: '45.7.0', dependencies: {} }).howlness.edition, undefined);
  });

  it('is refused when a PI package slipped back in, or when the editions are mixed up', () => {
    const payload = (dependencies) => {
      const dir = tmp();
      for (const file of GOOD) write(dir, file);
      write(dir, 'package.json', JSON.stringify(buildPackageJson({ version: '1.2.3', electron: '45.7.0', dependencies, edition: 'copilot' })));
      return dir;
    };
    assert.deepEqual(payloadProblems(payload({ ws: '^8' }), 'copilot'), []);
    assert.match(payloadProblems(payload({ '@earendil-works/pi-mcp': '1.8.0' }), 'copilot').join('\n'), /depends on the PI packages/);
    assert.match(payloadProblems(payload({ ws: '^8' }), 'full').join('\n'), /package name is howlness-app-copilot/);
  });
});

describe('payload package.json', () => {
  it('drops workspace packages from the dependencies and records the Electron it needs', () => {
    assert.deepEqual(payloadDependencies({ ws: '^8', '@howlness/protocol': '*', yaml: '^2' }), { ws: '^8', yaml: '^2' });
    const pkg = buildPackageJson({ version: '1.2.3', electron: '45.7.0', dependencies: {} });
    assert.equal(pkg.name, 'howlness-app');
    assert.equal(pkg.main, 'dist-electron/main.cjs');
    assert.equal(pkg.howlness.electron, '45.7.0');
    assert.equal(pkg.scripts, undefined);
    // Without it npm refuses the provenance-signed publish (E422, repository.url "").
    assert.equal(pkg.repository.url, 'git+https://github.com/diogojesusdev/howlness.git');
    assert.equal(buildPackageJson({ version: '1.2.3', electron: '45.7.0', dependencies: {}, edition: 'copilot' }).repository.url, pkg.repository.url);
  });

  it('refuses a version or Electron range that is not exact', () => {
    assert.throws(() => buildPackageJson({ version: '1.2', electron: '45.7.0', dependencies: {} }));
    assert.throws(() => buildPackageJson({ version: '1.2.3', electron: '^45.7.0', dependencies: {} }));
  });
});

describe('payloadProblems', () => {
  it('accepts the expected layout', () => {
    assert.deepEqual(payloadProblems(goodPayload()), []);
  });

  it('reports a missing file, a source file, a source map and a stray top-level entry', () => {
    const dir = goodPayload();
    fs.rmSync(path.join(dir, 'build', 'icon.png'));
    write(dir, 'engine/main.mjs.map');
    write(dir, 'dist/app.test.ts');
    write(dir, 'docs/readme.md');
    const problems = payloadProblems(dir).join('\n');
    assert.match(problems, /missing: build\/icon.png/);
    assert.match(problems, /must not ship: engine\/main.mjs.map/);
    assert.match(problems, /must not ship: dist\/app.test.ts/);
    assert.match(problems, /unexpected top-level entry: docs/);
  });

  it('reports electron, a workspace package and scripts among the dependencies', () => {
    const dir = goodPayload((pkg) => ({ ...pkg, dependencies: { electron: '45.7.0', '@howlness/protocol': '*' }, scripts: { postinstall: 'x' } }));
    const problems = payloadProblems(dir).join('\n');
    assert.match(problems, /workspace package/);
    assert.match(problems, /depends on electron/);
    assert.match(problems, /has scripts/);
  });
});

describe('installScriptPackages', () => {
  it('finds install hooks and binding.gyp, including nested and scoped packages, and honours the reviewed list', () => {
    const modules = tmp();
    write(modules, 'plain/package.json', JSON.stringify({ name: 'plain', scripts: { test: 'x', build: 'y' } }));
    write(modules, 'hooked/package.json', JSON.stringify({ name: 'hooked', scripts: { postinstall: 'node x.js' } }));
    write(modules, '@scope/native/package.json', JSON.stringify({ name: '@scope/native' }));
    write(modules, '@scope/native/binding.gyp', '{}');
    write(modules, 'outer/package.json', JSON.stringify({ name: 'outer' }));
    write(modules, 'outer/node_modules/inner/package.json', JSON.stringify({ name: 'inner', scripts: { preinstall: 'x' } }));
    const names = installScriptPackages(modules).map((item) => item.name).sort();
    assert.deepEqual(names, ['@scope/native', 'hooked', 'inner']);
    assert.deepEqual(installScriptPackages(modules, ['hooked']).map((item) => item.name).sort(), ['@scope/native', 'inner']);
  });
});
