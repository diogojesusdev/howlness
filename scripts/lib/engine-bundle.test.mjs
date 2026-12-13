import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createRebuildNotice,
  engineBundlePath,
  FAILED_NOTICE,
  keepLastGoodBundle,
  lastGoodBundlePath,
  rebuildNoticePlugin,
  REBUILT_NOTICE,
} from './engine-bundle.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Just enough of an esbuild build object to capture the plugin's onEnd handler. */
const capturePlugin = (plugin) => {
  let end = null;
  plugin.setup({ onEnd: (handler) => { end = handler; } });
  return (result) => end(result);
};

test('the bundle is the file the dev window starts its engine from', () => {
  assert.equal(engineBundlePath('C:\\repo'), path.join('C:\\repo', '.dev-cache', 'engine.mjs'));
});

test('a burst of rebuilds says it once, after the files stop changing', async () => {
  const lines = [];
  const notice = createRebuildNotice({ log: (line) => lines.push(line), quietMs: 30 });
  notice.rebuilt();
  await wait(10);
  notice.rebuilt();
  await wait(10);
  notice.rebuilt();
  assert.deepEqual(lines, []);
  await wait(60);
  assert.deepEqual(lines, [REBUILT_NOTICE]);
  notice.stop();
});

test('stopping drops a pending line', async () => {
  const lines = [];
  const notice = createRebuildNotice({ log: (line) => lines.push(line), quietMs: 10 });
  notice.rebuilt();
  notice.stop();
  await wait(40);
  assert.deepEqual(lines, []);
});

test('the launcher\'s own build is not a rebuild', async () => {
  const lines = [];
  const notice = createRebuildNotice({ log: (line) => lines.push(line), quietMs: 5 });
  const onEnd = capturePlugin(rebuildNoticePlugin(notice));
  onEnd({ errors: [] });
  await wait(20);
  assert.deepEqual(lines, []);
});

test('a later rebuild announces itself, a failed one says the old bundle stays', async () => {
  const lines = [];
  const notice = createRebuildNotice({ log: (line) => lines.push(line), quietMs: 5 });
  const onEnd = capturePlugin(rebuildNoticePlugin(notice));
  onEnd({ errors: [] });
  onEnd({ errors: [] });
  await wait(20);
  assert.deepEqual(lines, [REBUILT_NOTICE]);

  onEnd({ errors: [{ text: 'Expected identifier' }] });
  assert.deepEqual(lines, [REBUILT_NOTICE, FAILED_NOTICE]);
  notice.stop();
});

test('a failed build puts the last good bundle back, so a launch has something to start', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-bundle-'));
  const bundle = path.join(dir, 'engine.mjs');
  const copy = lastGoodBundlePath(bundle);
  const onEnd = capturePlugin(keepLastGoodBundle(bundle));

  fs.writeFileSync(bundle, 'export const v = 1;\n');
  onEnd({ errors: [] });
  assert.equal(fs.readFileSync(copy, 'utf8'), 'export const v = 1;\n');

  // esbuild deletes the output of a failed build: the plugin has to bring the previous one back.
  fs.rmSync(bundle);
  onEnd({ errors: [{ text: 'Unexpected ";"' }] });
  assert.equal(fs.readFileSync(bundle, 'utf8'), 'export const v = 1;\n');

  // A newer good build replaces the copy that is kept.
  fs.writeFileSync(bundle, 'export const v = 2;\n');
  onEnd({ errors: [] });
  fs.rmSync(bundle);
  onEnd({ errors: [{ text: 'Unexpected ";"' }] });
  assert.equal(fs.readFileSync(bundle, 'utf8'), 'export const v = 2;\n');
});

test('a first build that fails leaves nothing behind for a launch to load', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-bundle-'));
  const bundle = path.join(dir, 'engine.mjs');
  const onEnd = capturePlugin(keepLastGoodBundle(bundle));
  onEnd({ errors: [{ text: 'Unexpected ";"' }] });
  assert.equal(fs.existsSync(bundle), false);
  assert.equal(fs.existsSync(lastGoodBundlePath(bundle)), false);
});

test('a rebuild announcement restarts nothing: the notice is the whole effect', async () => {
  // The policy, spelled out: the object the dev loop holds has no start, stop or kill on it, so a rebuild cannot end
  // a running turn. Anyone who adds one has to change this test and the comment at the top of the module.
  const notice = createRebuildNotice({ log: () => {} });
  assert.deepEqual(Object.keys(notice).sort(), ['failed', 'rebuilt', 'stop']);
  notice.stop();
});
