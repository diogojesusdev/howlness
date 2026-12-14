import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findInCodeRoots } from '../../src/features/openspec/code-files.js';

let tmp = '';
const write = (file: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
};

beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codefiles-')); });
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }); });

describe('findInCodeRoots', () => {
  it('finds a file by repo prefix, relative path, absolute path and unique bare name', () => {
    const ui = path.join(tmp, 'ui');
    const api = path.join(tmp, 'api');
    write(path.join(ui, 'src/app/package-api.service.ts'));
    write(path.join(api, 'src/Main.java'));
    const roots = [{ name: 'equipment-planning-ui', scopeId: 's1', dir: ui }, { name: 'aggregator', scopeId: 's2', dir: api }];

    expect(findInCodeRoots(roots, 'equipment-planning-ui/src/app/package-api.service.ts')).toMatchObject({ scopeId: 's1', relative: 'src/app/package-api.service.ts' });
    expect(findInCodeRoots(roots, 'src/Main.java')).toMatchObject({ scopeId: 's2', relative: 'src/Main.java' });
    expect(findInCodeRoots(roots, path.join(ui, 'src/app/package-api.service.ts'))).toMatchObject({ scopeId: 's1' });
    expect(findInCodeRoots(roots, 'package-api.service.ts')).toMatchObject({ scopeId: 's1', relative: 'src/app/package-api.service.ts' });
  });

  it('refuses an ambiguous or unknown name', () => {
    const a = path.join(tmp, 'a');
    const b = path.join(tmp, 'b');
    write(path.join(a, 'x/index.ts'));
    write(path.join(b, 'y/index.ts'));
    const roots = [{ name: 'a', scopeId: null, dir: a }, { name: 'b', scopeId: null, dir: b }];
    expect(findInCodeRoots(roots, 'index.ts')).toBeNull();
    expect(findInCodeRoots(roots, 'nope.ts')).toBeNull();
  });
});
