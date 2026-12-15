import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { devElectronEnvironment, devElectronExecutable } from './dev-electron-executable.mjs';

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-dev-exe-'));
  dirs.push(root);
  const dist = path.join(root, 'electron-dist');
  fs.mkdirSync(path.join(root, 'apps', 'desktop', 'build'), { recursive: true });
  fs.mkdirSync(path.join(dist, 'resources'), { recursive: true });
  const electronPath = path.join(dist, 'electron.exe');
  const editor = path.join(root, 'editor.exe');
  fs.writeFileSync(electronPath, 'original');
  fs.writeFileSync(editor, 'editor');
  fs.writeFileSync(path.join(dist, 'resources', 'app.asar'), 'resources');
  fs.writeFileSync(path.join(root, 'apps', 'desktop', 'build', 'icon.ico'), 'icon');
  return { root, electronPath, editor };
}

test('keeps the renamed Windows executable in dev layout', () => {
  const env = { HOWLNESS_LAYOUT: 'installer', OTHER: 'value' };
  assert.deepEqual(devElectronEnvironment(env, 'win32'), { HOWLNESS_LAYOUT: 'dev', OTHER: 'value' });
  assert.deepEqual(devElectronEnvironment(env, 'linux'), env);
});

test('brands an isolated distribution once and refreshes it when the icon changes', () => {
  const input = fixture();
  let calls = 0;
  const brand = (_editor, executable) => {
    calls += 1;
    fs.writeFileSync(executable, 'branded');
  };
  const first = devElectronExecutable({ ...input, brand });
  assert.equal(fs.readFileSync(first, 'utf8'), 'branded');
  assert.equal(fs.readFileSync(input.electronPath, 'utf8'), 'original');
  assert.equal(fs.readFileSync(path.join(path.dirname(first), 'resources', 'app.asar'), 'utf8'), 'resources');
  assert.equal(devElectronExecutable({ ...input, brand }), first);
  assert.equal(calls, 1);
  fs.writeFileSync(path.join(input.root, 'apps', 'desktop', 'build', 'icon.ico'), 'new icon');
  const second = devElectronExecutable({ ...input, brand });
  assert.notEqual(second, first);
  assert.equal(calls, 2);
  fs.writeFileSync(input.electronPath, 'new electron');
  assert.notEqual(devElectronExecutable({ ...input, brand }), second);
  assert.equal(calls, 3);
});

test('does not cache an incomplete executable when branding fails', () => {
  const input = fixture();
  assert.throws(() => devElectronExecutable({ ...input, brand: () => { throw new Error('branding failed'); } }), /branding failed/);
  assert.deepEqual(fs.readdirSync(path.join(input.root, '.dev-cache', 'electron')), []);
});
