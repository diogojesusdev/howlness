import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { changesDependencies, describeNames, dirtyFiles, missingDependencies } from './landing-deps.mjs';

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-deps-'));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}

describe('changesDependencies', () => {
  it('is true for any manifest or lockfile and false otherwise', () => {
    assert.equal(changesDependencies(['apps/engine/package.json']), true);
    assert.equal(changesDependencies(['README.md', 'package-lock.json']), true);
    assert.equal(changesDependencies(['apps/engine/src/main.ts', 'packages/protocol/src/index.ts']), false);
    assert.equal(changesDependencies(['docs/my-package.json.md']), false);
  });
});

describe('missingDependencies', () => {
  it('names what a manifest lists and node_modules lacks, hoisted or workspace-local', () => {
    const root = tree({
      'package.json': JSON.stringify({ devDependencies: { vitest: '1' } }),
      'apps/engine/package.json': JSON.stringify({ dependencies: { ws: '1', 'node-pty': '1', '@howlness/protocol': '*' } }),
      'apps/desktop/package.json': JSON.stringify({ dependencies: { '@xterm/xterm': '1', svelte: '1' } }),
      'node_modules/vitest/package.json': '{}',
      'node_modules/ws/package.json': '{}',
      'apps/desktop/node_modules/svelte/package.json': '{}',
    });
    try {
      assert.deepEqual(missingDependencies(root), [
        { name: '@xterm/xterm', workspace: 'apps/desktop' },
        { name: 'node-pty', workspace: 'apps/engine' },
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('finds nothing missing in a complete install and skips unreadable manifests', () => {
    const root = tree({
      'package.json': JSON.stringify({ dependencies: { a: '1' } }),
      'node_modules/a/package.json': '{}',
      'apps/broken/package.json': '{ not json',
    });
    try {
      assert.deepEqual(missingDependencies(root), []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('describeNames', () => {
  it('lists a few names and counts the rest', () => {
    assert.equal(describeNames(['a', 'b']), 'a, b');
    assert.equal(describeNames(['a', 'a', 'b', 'c', 'd', 'e']), 'a, b, c and 2 more');
  });
});

describe('dirtyFiles', () => {
  it('names the paths from porcelain output, renames by their new name', () => {
    assert.equal(dirtyFiles(' M package-lock.json\n?? notes.txt\nR  old.js -> new.js'), 'package-lock.json, notes.txt, new.js');
    assert.equal(dirtyFiles(' M a\n M b\n M c', 2), 'a, b and 1 more');
    assert.equal(dirtyFiles(''), '');
  });
});
