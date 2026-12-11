import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ViewPreferenceStore } from './view-preference.js';

let directory: string | null = null;
afterEach(() => {
  if (!directory) return;
  const file = path.join(directory, 'interface.json');
  if (fs.existsSync(file)) fs.unlinkSync(file);
  fs.rmdirSync(directory);
  directory = null;
});

describe('startup interface preference', () => {
  it('defaults to desktop and persists a changed preference', () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'howlness-view-'));
    const file = path.join(directory, 'interface.json');
    expect(new ViewPreferenceStore(file).read()).toBe('desktop');
    new ViewPreferenceStore(file).write('browser');
    expect(new ViewPreferenceStore(file).read()).toBe('browser');
    new ViewPreferenceStore(file).write('desktop');
    expect(new ViewPreferenceStore(file).read()).toBe('desktop');
  });

  it('reports an invalid saved preference rather than silently replacing it', () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'howlness-view-'));
    const file = path.join(directory, 'interface.json');
    fs.writeFileSync(file, '{"view":"invalid"}');
    expect(() => new ViewPreferenceStore(file).read()).toThrow('Invalid startup interface preference');
  });
});
