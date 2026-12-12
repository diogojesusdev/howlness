import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { pageDirs, pageIsFresh, sourceHash } from './dev-page.mjs';

const dirs = [];
function checkout() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-page-'));
  dirs.push(root);
  write(root, 'apps/desktop/src/main.ts', 'main');
  write(root, 'apps/desktop/src/lib/a.svelte', 'a');
  write(root, 'apps/desktop/index.html', '<html>');
  write(root, 'packages/protocol/src/index.ts', 'proto');
  write(root, 'package-lock.json', '{}');
  return root;
}
function write(root, file, text) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
}
function stamp(root, hash) {
  write(root, '.dev-cache/page/index.html', 'built');
  write(root, '.dev-cache/page/.source-hash', hash);
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('sourceHash', () => {
  it('is the same for the same sources, and changes with any source file', () => {
    const root = checkout();
    const before = sourceHash(root);
    assert.equal(sourceHash(root), before);
    write(root, 'apps/desktop/src/lib/a.svelte', 'a2');
    assert.notEqual(sourceHash(root), before);
  });

  it('follows the shared protocol package, the lockfile and new or removed files', () => {
    const root = checkout();
    const base = sourceHash(root);
    write(root, 'packages/protocol/src/index.ts', 'proto2');
    const proto = sourceHash(root);
    assert.notEqual(proto, base);
    write(root, 'package-lock.json', '{"a":1}');
    const lock = sourceHash(root);
    assert.notEqual(lock, proto);
    write(root, 'apps/desktop/src/new.ts', 'x');
    assert.notEqual(sourceHash(root), lock);
  });

  it('ignores tests, node_modules and the build cache itself', () => {
    const root = checkout();
    const before = sourceHash(root);
    write(root, 'apps/desktop/src/lib/a.test.ts', 'test');
    write(root, 'apps/desktop/src/node_modules/x/index.js', 'x');
    write(root, '.dev-cache/page/assets/x.js', 'built');
    assert.equal(sourceHash(root), before);
  });
});

describe('pageIsFresh', () => {
  it('needs a built page stamped with the current hash', () => {
    const root = checkout();
    assert.equal(pageIsFresh(root), false);
    stamp(root, sourceHash(root));
    assert.equal(pageIsFresh(root), true);
    write(root, 'apps/desktop/src/main.ts', 'edited');
    assert.equal(pageIsFresh(root), false);
  });

  it('is not fresh when the stamp is there but the page is not', () => {
    const root = checkout();
    stamp(root, sourceHash(root));
    fs.rmSync(path.join(pageDirs(root).page, 'index.html'));
    assert.equal(pageIsFresh(root), false);
  });
});
