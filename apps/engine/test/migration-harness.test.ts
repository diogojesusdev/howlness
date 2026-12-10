import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './helpers/tmp.js';

/**
 * The self-update feature is gone, but data it wrote survives: `scopes.json` can
 * still mark a scope as the app's own checkout (`self`), and `settings.json` can
 * still hold a `harness` section and `'harness'` as the default preset. Loading
 * drops all three, so the removed feature cannot come back through stored data.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  previous = process.env.HOWLNESS_DATA_DIR;
  dataDir = tempDir('migration-harness-');
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('stored data from the removed self-update feature', () => {
  it('drops `self` from stored scopes, keeping the scope', async () => {
    const folder = path.join(dataDir, 'checkout');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(
      path.join(dataDir, 'scopes.json'),
      JSON.stringify({
        ordered: true,
        scopes: [
          { id: 'self', kind: 'folder', path: folder, name: 'howlness', self: true },
          { id: 'other', kind: 'folder', path: folder, name: 'Other' },
        ],
      }),
      'utf8',
    );

    const { ScopeStore } = await import('../src/scopes.js');
    const scopes = new ScopeStore().list();

    expect(scopes.map((scope) => scope.name)).toEqual(['howlness', 'Other']);
    expect(scopes.some((scope) => 'self' in scope)).toBe(false);
  });

  it('drops the stored `harness` settings section and the harness default preset', async () => {
    fs.writeFileSync(
      path.join(dataDir, 'settings.json'),
      JSON.stringify({ defaultPresetId: 'harness', harness: { autoApply: true }, theme: 'light' }),
      'utf8',
    );

    const { SettingsStore } = await import('../src/config.js');
    const settings = new SettingsStore().get();

    expect('harness' in settings).toBe(false);
    expect(settings.defaultPresetId).toBeNull();
    expect(settings.theme).toBe('light');
  });
});
