import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isDevLoopOf } from './dev-running.mjs';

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
