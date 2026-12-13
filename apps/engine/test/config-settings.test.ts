import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SettingsStore } from '../src/config.js';
import { paths } from '../src/paths.js';

let root = '';
let previous: string | undefined;
beforeAll(() => {
  previous = process.env.HOWLNESS_DATA_DIR;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-settings-'));
  process.env.HOWLNESS_DATA_DIR = root;
});
afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(root, { recursive: true, force: true });
});

describe('settings files written by older versions', () => {
  it('ignores a key the app no longer reads instead of failing on it', () => {
    // f0912bc added an app-level parallel cap and a later change removed it again; the key can still be in settings.json.
    fs.writeFileSync(paths.settings(), JSON.stringify({ defaultPresetId: 'explorer', maxParallelSessions: 12 }));
    const store = new SettingsStore();
    expect(store.get().defaultPresetId).toBe('explorer');
    // Saving another setting works and keeps the file usable.
    expect(store.save({ defaultThinking: 'low' }).defaultThinking).toBe('low');
    const written = JSON.parse(fs.readFileSync(paths.settings(), 'utf8')) as Record<string, unknown>;
    expect(written.defaultThinking).toBe('low');
    expect(written.defaultPresetId).toBe('explorer');
  });
});
