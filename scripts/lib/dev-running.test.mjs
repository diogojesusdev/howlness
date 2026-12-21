import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { devControlEndpoint, isDevLoopOf, listenForShow, requestShow } from './dev-running.mjs';

const root = 'C:\\Users\\me\\OneDrive - Org\\howlness';

describe('isDevLoopOf', () => {
  it('matches this checkout\'s own dev loop', () => {
    assert.equal(isDevLoopOf(root, `"C:\\node.exe" "${root}\\scripts\\dev-electron.mjs" --built`), true);
    assert.equal(isDevLoopOf(root, `node ${root}\\scripts\\dev-electron.mjs`), true);
  });

  it('ignores case and forward slashes', () => {
    assert.equal(isDevLoopOf(root, `node "${root.toUpperCase().replaceAll('\\', '/')}/scripts/dev-electron.mjs"`), true);
  });

  it('does not mistake a worktree session under the checkout for the checkout', () => {
    assert.equal(isDevLoopOf(root, `node "${root}\\.worktrees\\fix-x\\scripts\\dev-electron.mjs"`), false);
  });

  it('ignores unrelated and empty command lines', () => {
    assert.equal(isDevLoopOf(root, `node "${root}\\scripts\\dev-launch.mjs"`), false);
    assert.equal(isDevLoopOf(root, `node "${root}\\scripts\\dev-electron.mjs.bak"`), false);
    assert.equal(isDevLoopOf(root, ''), false);
    assert.equal(isDevLoopOf(root, null), false);
  });
});

describe('dev control channel', () => {
  it('tells a listening dev loop to show its window', async () => {
    const root = path.join(os.tmpdir(), `howlness-show-${process.pid}-${Date.now()}`);
    let shown = 0;
    const listener = listenForShow(root, () => { shown += 1; });
    await listener.ready;
    try {
      assert.equal(await requestShow(root), true);
      assert.equal(shown, 1);
    } finally {
      await listener.close();
    }
  });

  it('reports false when no dev loop is listening', async () => {
    const root = path.join(os.tmpdir(), `howlness-no-loop-${process.pid}-${Date.now()}`);
    assert.equal(await requestShow(root, { timeoutMs: 200 }), false);
  });

  it('gives each checkout its own endpoint', () => {
    assert.notEqual(devControlEndpoint('C:\\one\\howlness'), devControlEndpoint('C:\\two\\howlness'));
    assert.equal(devControlEndpoint('C:\\One\\howlness'), devControlEndpoint('c:\\one\\howlness'));
  });
});
