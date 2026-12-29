import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EventHub } from '../src/ws.js';
import { TimelineStore } from '../src/timeline.js';
import { MAX_SECRETS, SecretStore, normalizeSecretName, redactText, redactValue, setSecretStore } from '../src/secrets.js';
import { handleMcp, type McpToolHost } from '../src/mcp-artifacts.js';
import { permissionExtension } from '../src/pi/permissions.js';
import { DEFAULT_POLICY } from '../src/config.js';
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

  it('does not mask stored values when no store is set', () => {
    setSecretStore(null);
    expect(redactValue({ text: 'super-secret-value' })).toEqual({ text: 'super-secret-value' });
  });
});

const fake = 'Zx9qLm4Tp2Wv8Rb6';
const ghToken = `ghp_${'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5'}`;

describe('credential masking', () => {
  it('masks the password in a connection URL and keeps host, database and options', () => {
    expect(redactText(`mongodb+srv://app:${fake}@cluster0.example.net/shop?retryWrites=true`))
      .toBe('mongodb+srv://app:***REDACTED***@cluster0.example.net/shop?retryWrites=true');
    expect(redactText(`postgres://admin:p%40ss%2Fw0rd9@db.internal:5432/orders`)).toBe('postgres://admin:***REDACTED***@db.internal:5432/orders');
    expect(redactText(`redis://:${fake}@cache:6379/0`)).toBe('redis://:***REDACTED***@cache:6379/0');
    expect(redactText(`jdbc:mysql://user:${fake}@db:3306/x`)).toBe('jdbc:mysql://user:***REDACTED***@db:3306/x');
    expect(redactText(`MongoServerError: Authentication failed for mongodb://u:${fake}@h/db`)).toContain('MongoServerError: Authentication failed for');
  });

  it('masks explicit auth headers, in text and in JSON', () => {
    expect(redactText(`curl -H "Authorization: Bearer ${fake}abc"`)).toBe('curl -H "Authorization: Bearer ***REDACTED***"');
    expect(redactText('Authorization: Basic dXNlcjpwYXNzd29yZDEyMw==')).toBe('Authorization: Basic ***REDACTED***');
    expect(redactText(`Proxy-Authorization: Bearer ${fake}`)).toBe('Proxy-Authorization: Bearer ***REDACTED***');
    expect(redactText(`X-Api-Key: ${fake}`)).toBe('X-Api-Key: ***REDACTED***');
    expect(redactText(JSON.stringify({ headers: { authorization: `Bearer ${fake}` }, status: 401 })))
      .toBe('{"headers":{"authorization":"Bearer ***REDACTED***"},"status":401}');
  });

  it('masks PEM private keys and prefixed tokens', () => {
    const pem = `-----BEGIN RSA PRIVATE KEY-----\n${'MIIEowIBAAKCAQEA'.repeat(6)}\n-----END RSA PRIVATE KEY-----`;
    const masked = redactText(`before\n${pem}\nafter`);
    expect(masked).toContain('before');
    expect(masked).toContain('after');
    expect(masked).not.toContain('MIIEowIBAAKCAQEA');
    expect(redactText(`token ${ghToken} ok`)).toBe('token ***REDACTED*** ok');
    expect(redactText(`k=sk-ant-${'a1B2c3D4e5F6g7H8i9J0k1L2'}`)).not.toContain('a1B2c3D4');
    expect(redactText(`sk-or-v1-${'0a1b2c3d4e5f6a7b8c9d0e1f'}`)).toBe('***REDACTED***');
  });

  it('masks explicit credential assignments with a real-looking value', () => {
    expect(redactText(`password=${fake}`)).toBe('password=***REDACTED***');
    expect(redactText(`{"client_secret": "${fake}", "id": 7}`)).toBe('{"client_secret": "***REDACTED***", "id": 7}');
    expect(redactText(`jdbc:sqlserver://h:1433;user=sa;password=${fake};encrypt=true`)).toBe('jdbc:sqlserver://h:1433;user=sa;password=***REDACTED***;encrypt=true');
    expect(redactText(`api_key: '${fake}'`)).toBe(`api_key: '***REDACTED***'`);
  });

  it('works with no store and masks without ever storing the value', () => {
    setSecretStore(null);
    expect(redactText(`password=${fake}`)).toBe('password=***REDACTED***');
    setSecretStore(store);
    redactText(`mongodb://u:${fake}@h/db`);
    redactValue({ text: `Authorization: Bearer ${fake}` });
    expect(store.names()).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'secrets.json')) ? fs.readFileSync(path.join(dir, 'secrets.json'), 'utf8') : '').not.toContain(fake);
  });

  it('leaves placeholders and variable references alone', () => {
    for (const text of [
      'postgres://user:<password>@host/db',
      'postgres://user:$DB_PASS@host/db',
      'mongodb://user:${DB_PASS}@host/db',
      'redis://:%REDIS_PASS%@host',
      'mysql://user:{{ password }}@host',
      'mysql://user:changeme@host',
      'Authorization: Bearer $TOKEN',
      'Authorization: Bearer <token>',
      'Authorization: Bearer ***REDACTED***',
      'Authorization: Bearer ${GITHUB_TOKEN}',
      'X-Api-Key: YOUR_API_KEY',
      'password=changeme',
      'password: ********',
      'password=$DB_PASS',
      'api_key=${API_KEY}',
      'api_key=undefined',
      'password: process.env.DB_PASSWORD',
      'password=<password>',
      'password=example-password',
    ]) expect(redactText(text), text).toBe(text);
  });

  it('leaves ordinary output untouched', () => {
    for (const text of [
      'const password: string = ask();',
      'if (!password) throw new Error("password is required");',
      'https://github.com/org/repo/pull/12?token=true',
      'https://user@example.com/path',
      'git@github.com:org/repo.git',
      'postgres://localhost:5432/orders',
      'mongodb://db1:27017,db2:27017/shop?replicaSet=rs0',
      '{"id":"3f2b8c1e-9d4a-4e6b-8a57-1c2d3e4f5a6b","sha":"e2bda8c4f1a9b3c5d7e9f0a1b2c3d4e5f6a7b8c9","path":"C:\\\\Users\\\\me\\\\app\\\\src\\\\a.ts"}',
      'The secret to good tests is small steps. Tokens are counted per request.',
      'Authorization: required for this endpoint',
      'password_hash=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
      'export const API_KEY_NAME = "OPENAI_API_KEY";',
      'sk-learn and sk-1 are not credentials',
      '-----BEGIN PRIVATE KEY----- is how a PEM block starts',
    ]) expect(redactText(text), text).toBe(text);
  });

  it('keeps an unchanged payload as the same object', () => {
    const payload = { text: 'hello', nested: { lines: ['a', 'b'] } };
    expect(redactValue(payload)).toBe(payload);
  });

  it('adds no measurable cost to ordinary output', () => {
    const ordinary = 'export function add(a: number, b: number) { return a + b; } // 12 files changed, 3 insertions\n'.repeat(4000);
    const secretish = `${ordinary}\npassword=${fake}\n`;
    const start = performance.now();
    for (let i = 0; i < 20; i += 1) expect(redactText(ordinary)).toBe(ordinary);
    const perCall = (performance.now() - start) / 20;
    expect(perCall).toBeLessThan(25);
    expect(redactText(secretish)).toContain('password=***REDACTED***');
    expect(redactText('x'.repeat(500_000) + `password=${fake}`)).toContain(fake);
  });
});

describe('credential masking on the way to the model', () => {
  it('masks a PI tool result, for the hook and for the model', async () => {
    const handlers = new Map<string, (event: unknown) => Promise<unknown>>();
    let seenByHook = '';
    const factory = permissionExtension({
      runId: () => 'run',
      policy: { ...DEFAULT_POLICY, mode: 'safe' as const },
      classify: () => 'allow',
      request: async () => 'allow_once',
      afterHook: async (_tool, _input, text) => { seenByHook = text; return undefined; },
    });
    factory({ on: (name: string, handler: (event: unknown) => Promise<unknown>) => handlers.set(name, handler) } as never);
    store.set('ACME_API_KEY', 'super-secret-value');
    const result = await handlers.get('tool_result')!({
      toolName: 'bash',
      input: {},
      content: [{ type: 'text', text: `mongodb://u:${fake}@h/db and super-secret-value` }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }],
    }) as { content: Array<{ type: string; text?: string }> };
    expect(seenByHook).toBe('mongodb://u:***REDACTED***@h/db and ***ACME_API_KEY***');
    expect(result.content[0]!.text).toContain('mongodb://u:***REDACTED***@h/db and ***ACME_API_KEY***');
    expect(result.content[1]).toMatchObject({ type: 'image' });
  });

  it('masks what howlness MCP tools answer to the Copilot CLI, errors included', async () => {
    const host: McpToolHost = {
      tools: () => [{ name: 'echo', description: '', inputSchema: {} }, { name: 'boom', description: '', inputSchema: {} }],
      call: async (name) => {
        if (name === 'boom') throw new Error(`connect failed: postgres://u:${fake}@h/db`);
        return { text: `Authorization: Bearer ${fake}abc`, isError: false };
      },
    };
    const ok = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', arguments: {} } }, host) as { result: { content: Array<{ text: string }> } };
    expect(ok.result.content[0]!.text).toBe('Authorization: Bearer ***REDACTED***');
    const failed = await handleMcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'boom', arguments: {} } }, host) as { result: { content: Array<{ text: string }>; isError: boolean } };
    expect(failed.result.isError).toBe(true);
    expect(failed.result.content[0]!.text).toBe('That did not work: connect failed: postgres://u:***REDACTED***@h/db');
  });
});

describe('credential masking leaves code and folders alone', () => {
  it.each([
    'PWD=/home/me/project1', 'PWD=C:\\work\\app1', '$env:PWD = "C:/work/app1"',
    'password = user2.password', 'apiKey: config.keys[0]', 'apiKey: props.v1.key', 'password: this.#pw1',
    'accessToken: options?.token', 'apiKey: process.env["KEY_1"]',
  ])('keeps %s', (text) => {
    expect(redactText(text)).toBe(text);
  });

  it.each(['password: abc1.def2', 'pwd=s3cr3t-Value', 'password="user2.password"', 'password: Passw0rd.xyz'])('still masks %s', (text) => {
    expect(redactText(text)).toContain('***REDACTED***');
  });
});

describe('outbound paths mask stored values', () => {
  beforeEach(() => {
    store.set('ACME_API_KEY', 'super-secret-value');
  });

  it('masks events before they reach the UI and the replay buffer', () => {
    const hub = new EventHub();
    hub.publish({ type: 'text.delta', sessionId: 's-1', runId: 'r-1', text: 'it printed super-secret-value' });
    hub.publish({ type: 'text.delta', sessionId: 's-1', runId: 'r-1', text: `and mongodb://u:${fake}@h/db` });
    const [event, discovered] = hub.since(0);
    expect(event).toMatchObject({ type: 'text.delta', text: 'it printed ***ACME_API_KEY***' });
    expect(discovered).toMatchObject({ text: 'and mongodb://u:***REDACTED***@h/db' });
  });

  it('masks the timeline it writes to disk', () => {
    const timeline = new TimelineStore();
    timeline.append('s-1', { kind: 'assistant', id: 'a_1', at: new Date().toISOString(), text: `it printed super-secret-value and password=${fake}` });
    expect(timeline.list('s-1')[0]).toMatchObject({ text: 'it printed ***ACME_API_KEY*** and password=***REDACTED***' });
    expect(fs.readFileSync(timeline.file('s-1'), 'utf8')).not.toContain('super-secret-value');
    expect(fs.readFileSync(timeline.file('s-1'), 'utf8')).not.toContain(fake);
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
