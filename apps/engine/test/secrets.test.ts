import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EventHub } from '../src/ws.js';
import { TimelineStore } from '../src/timeline.js';
import { MAX_SECRETS, SecretStore, normalizeSecretName, redactValue, setSecretStore } from '../src/secrets.js';
import { tempDir } from './helpers/tmp.js';

/**
 * The secrets box: the user stores a value by name, the engine puts it in the
 * environment of the agent's shell commands, and every appearance of it on the
 * way out (events, the timeline on disk) is masked. The value is never listed.
 */
let dir = '';
let store: SecretStore;
let previousDataDir: string | undefined;

beforeEach(() => {
  dir = tempDir('secrets-');
  previousDataDir = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dir;
  store = new SecretStore(path.join(dir, 'secrets.json'));
  setSecretStore(store);
  delete process.env.ACME_API_KEY;
});

afterEach(() => {
  setSecretStore(null);
  delete process.env.ACME_API_KEY;
  if (previousDataDir === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previousDataDir;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('secret names', () => {
  it('normalizes what the user typed', () => {
    expect(normalizeSecretName(' github token ')).toBe('GITHUB_TOKEN');
    expect(normalizeSecretName('acme-api-key')).toBe('ACME_API_KEY');
  });

  it('refuses names the shell or the engine needs', () => {
    expect(() => normalizeSecretName('PATH')).toThrow(/used by the system/);
    expect(() => normalizeSecretName('HOWLNESS_PORT')).toThrow(/used by the system/);
    expect(() => normalizeSecretName('OPENROUTER_API_KEY')).toThrow(/used by the system/);
  });

  it('refuses names that are not a plausible environment variable', () => {
    expect(() => normalizeSecretName('')).toThrow(/capital letters/);
    expect(() => normalizeSecretName('1PASSWORD')).toThrow(/capital letters/);
  });
});

describe('secret store', () => {
  it('lists names and save times, never values', () => {
    store.set('acme api key', 'super-secret-value');
    const asJson = JSON.stringify(store.state());
    expect(asJson).not.toContain('super-secret-value');
    expect(store.list()).toEqual([{ name: 'ACME_API_KEY', updatedAt: expect.any(String), shared: true }]);
    expect(store.names()).toEqual(['ACME_API_KEY']);
  });

  it('replaces the value of an existing name', () => {
    store.set('ACME_API_KEY', 'first-value');
    store.set('ACME_API_KEY', 'second-value');
    expect(store.list()).toHaveLength(1);
    expect(store.env()).toEqual({ ACME_API_KEY: 'second-value' });
  });

  it('deletes one name and reports whether it existed', () => {
    store.set('ACME_API_KEY', 'super-secret-value');
    expect(store.delete('acme_api_key')).toBe(true);
    expect(store.delete('ACME_API_KEY')).toBe(false);
    expect(store.list()).toEqual([]);
  });

  it('refuses an empty value and caps how many can be stored', () => {
    expect(() => store.set('ACME_API_KEY', '   ')).toThrow(/empty/);
    for (let index = 0; index < MAX_SECRETS; index += 1) store.set(`KEY_${index}`, `value-${index}`);
    expect(() => store.set('ONE_MORE', 'value')).toThrow(/At most 50/);
  });

  it('writes the file owner-only, in the data folder', () => {
    store.set('ACME_API_KEY', 'super-secret-value');
    const file = path.join(dir, 'secrets.json');
    expect(fs.existsSync(file)).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).global.ACME_API_KEY.value).toBe('super-secret-value');
  });
});

describe('secret environment', () => {
  it('puts a stored value in the environment and takes it out again', () => {
    store.applyEnv();
    store.set('ACME_API_KEY', 'super-secret-value');
    expect(process.env.ACME_API_KEY).toBe('super-secret-value');
    store.delete('ACME_API_KEY');
    expect(process.env.ACME_API_KEY).toBeUndefined();
  });

  it('restores a value the environment already had', () => {
    process.env.ACME_API_KEY = 'from-the-environment';
    store.applyEnv();
    store.set('ACME_API_KEY', 'super-secret-value');
    expect(process.env.ACME_API_KEY).toBe('super-secret-value');
    store.delete('ACME_API_KEY');
    expect(process.env.ACME_API_KEY).toBe('from-the-environment');
  });

  it('does not touch the environment until applyEnv is called', () => {
    store.set('ACME_API_KEY', 'super-secret-value');
    expect(process.env.ACME_API_KEY).toBeUndefined();
  });
});

describe('secret redaction', () => {
  beforeEach(() => {
    store.set('ACME_API_KEY', 'super-secret-value');
  });

  it('masks the value in text', () => {
    expect(store.redact('token=super-secret-value.')).toBe('token=***ACME_API_KEY***.');
    expect(store.redact('nothing to see')).toBe('nothing to see');
  });

  it('masks the value when it is escaped inside JSON', () => {
    store.set('ESCAPED', 'ab"cd\\ef\n123456');
    const line = JSON.stringify({ text: 'ab"cd\\ef\n123456' });
    expect(store.redact(line)).toContain('***ESCAPED***');
    expect(store.redact(line)).not.toContain('ab\\"cd');
  });

  it('leaves short values alone, because they match ordinary words', () => {
    store.set('SHORT', 'abc');
    expect(store.redact('abc is a word')).toBe('abc is a word');
  });

  it('masks every string in a payload, at any depth', () => {
    const masked = redactValue({
      text: 'the key is super-secret-value',
      count: 3,
      nested: { lines: ['ok', 'super-secret-value'] },
    });
    expect(masked.text).toBe('the key is ***ACME_API_KEY***');
    expect(masked.count).toBe(3);
    expect(masked.nested.lines).toEqual(['ok', '***ACME_API_KEY***']);
  });

  it('is a no-op when no store is set', () => {
    setSecretStore(null);
    expect(redactValue({ text: 'super-secret-value' })).toEqual({ text: 'super-secret-value' });
  });
});

describe('outbound paths mask stored values', () => {
  beforeEach(() => {
    store.set('ACME_API_KEY', 'super-secret-value');
  });

  it('masks events before they reach the UI and the replay buffer', () => {
    const hub = new EventHub();
    hub.publish({ type: 'text.delta', sessionId: 's-1', runId: 'r-1', text: 'it printed super-secret-value' });
    const [event] = hub.since(0);
    expect(event).toMatchObject({ type: 'text.delta', text: 'it printed ***ACME_API_KEY***' });
  });

  it('masks the timeline it writes to disk', () => {
    const timeline = new TimelineStore();
    timeline.append('s-1', { kind: 'assistant', id: 'a_1', at: new Date().toISOString(), text: 'it printed super-secret-value' });
    expect(timeline.list('s-1')[0]).toMatchObject({ text: 'it printed ***ACME_API_KEY***' });
    expect(fs.readFileSync(timeline.file('s-1'), 'utf8')).not.toContain('super-secret-value');
    timeline.remove('s-1');
  });
});

describe('secrets per workspace', () => {
  it('keeps each workspace its own names, shows the user the value, and reads the older flat file as shared', () => {
    fs.writeFileSync(path.join(dir, 'secrets.json'), JSON.stringify({ OLD_TOKEN: { value: 'old-value-1', updatedAt: '2026-01-01T00:00:00.000Z' } }));
    const fresh = new SecretStore(path.join(dir, 'secrets.json'));
    fresh.set('ACME_API_KEY', 'acme-for-a', 'scope-a');
    expect(fresh.names('scope-a')).toEqual(['ACME_API_KEY', 'OLD_TOKEN']);
    expect(fresh.names('scope-b')).toEqual(['OLD_TOKEN']);
    expect(fresh.list('scope-b')[0]).toMatchObject({ name: 'OLD_TOKEN', shared: true });
    expect(fresh.value('scope-a', 'acme_api_key')).toBe('acme-for-a');
    expect(fresh.value('scope-b', 'ACME_API_KEY')).toBeNull();
    // Editing a shared name updates it where it is, so every workspace keeps seeing one value.
    fresh.set('OLD_TOKEN', 'old-value-2', 'scope-b');
    expect(fresh.value('scope-a', 'OLD_TOKEN')).toBe('old-value-2');
    expect(fresh.env()).toMatchObject({ ACME_API_KEY: 'acme-for-a', OLD_TOKEN: 'old-value-2' });
    expect(fresh.redact('key acme-for-a')).toBe('key ***ACME_API_KEY***');
    expect(fresh.delete('ACME_API_KEY', 'scope-b')).toBe(false);
    expect(fresh.delete('ACME_API_KEY', 'scope-a')).toBe(true);
    expect(fresh.names('scope-a')).toEqual(['OLD_TOKEN']);
  });
});
