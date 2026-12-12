import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { staleDependencies } from './installed-deps.mjs';

const dirs = [];
function checkout(lockPackages, installed) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-deps-'));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: lockPackages }));
  for (const [where, version] of Object.entries(installed)) {
    fs.mkdirSync(path.join(dir, where), { recursive: true });
    fs.writeFileSync(path.join(dir, where, 'package.json'), JSON.stringify({ version }));
  }
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('staleDependencies', () => {
  const lock = {
    '': { devDependencies: { vite: '^8.0.0' } },
    'apps/desktop': { dependencies: { '@xterm/xterm': '^6.0.0', svelte: '^5.0.0', '@howlness/protocol': '*', fsevents: '*' } },
    'node_modules/vite': { version: '8.4.2' },
    'node_modules/@xterm/xterm': { version: '6.0.0' },
    'node_modules/svelte': { version: '5.60.2' },
    'apps/desktop/node_modules/svelte': { version: '5.61.0' },
    'node_modules/@howlness/protocol': { resolved: 'packages/protocol', link: true },
    'node_modules/fsevents': { version: '2.3.3', optional: true },
  };

  it('is empty when every direct dependency is installed at the locked version', () => {
    const dir = checkout(lock, { 'node_modules/vite': '8.4.2', 'node_modules/@xterm/xterm': '6.0.0', 'apps/desktop/node_modules/svelte': '5.61.0' });
    assert.deepEqual(staleDependencies(dir), []);
  });

  it('reports a package the lock added but node_modules does not have', () => {
    const dir = checkout(lock, { 'node_modules/vite': '8.4.2', 'apps/desktop/node_modules/svelte': '5.61.0' });
    assert.deepEqual(staleDependencies(dir), [{ name: '@xterm/xterm', where: 'node_modules/@xterm/xterm', locked: '6.0.0', installed: null }]);
  });

  it('reports an installed version the lock has moved past, preferring the workspace copy', () => {
    const dir = checkout(lock, { 'node_modules/vite': '8.3.0', 'node_modules/@xterm/xterm': '6.0.0', 'node_modules/svelte': '5.60.2', 'apps/desktop/node_modules/svelte': '5.60.2' });
    assert.deepEqual(staleDependencies(dir).map((item) => `${item.where}@${item.installed}`), ['node_modules/vite@8.3.0', 'apps/desktop/node_modules/svelte@5.60.2']);
  });

  it('has nothing to say without a lockfile', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-deps-'));
    dirs.push(dir);
    assert.deepEqual(staleDependencies(dir), []);
  });
});
