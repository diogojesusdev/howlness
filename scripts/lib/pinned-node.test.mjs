import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { installNodeHint, pinnedNodePath } from './pinned-node.mjs';

describe('the pinned Node', () => {
  it('is node.exe at the top on Windows and bin/node elsewhere', () => {
    assert.equal(pinnedNodePath('/r', 'win32'), path.join('/r', '.tools', 'node', 'node.exe'));
    assert.equal(pinnedNodePath('/r', 'darwin'), path.join('/r', '.tools', 'node', 'bin', 'node'));
    assert.equal(pinnedNodePath('/r', 'linux'), path.join('/r', '.tools', 'node', 'bin', 'node'));
  });

  it('names an install command that exists on the platform', () => {
    assert.match(installNodeHint('win32'), /winget/);
    assert.match(installNodeHint('darwin'), /brew/);
  });
});
