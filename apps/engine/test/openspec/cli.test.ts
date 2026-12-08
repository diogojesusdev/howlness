import { describe, expect, it } from 'vitest';
import type { ExecOptions, ExecResult } from '../../src/exec.js';
import {
  buildCommand,
  extractJson,
  OpenSpecCli,
  parseDoctor,
  parseValidation,
  parseVersion,
  pickBinary,
  quoteCmdArg,
  type Runner,
} from '../../src/features/openspec/cli.js';
import { capture } from './fixtures.js';

interface Call {
  command: string;
  args: string[];
  options: ExecOptions;
}

/** A fake process runner: answers by the joined argument list, records every call. */
function fakeRunner(answers: Record<string, Partial<ExecResult>>, calls: Call[] = []): Runner {
  return async (command, args, options) => {
    calls.push({ command, args, options });
    const key = [command, ...args].join(' ');
    const match = Object.keys(answers).find((pattern) => key.includes(pattern));
    return { code: 0, stdout: '', stderr: '', ...(match ? answers[match] : { code: 1, stderr: `unknown: ${key}` }) };
  };
}

describe('command building', () => {
  it('runs an .exe directly and a .cmd shim through cmd.exe with a quoted line', () => {
    expect(buildCommand('C:\\tools\\openspec.exe', ['validate', '--all', '--json'], 'win32')).toEqual({
      command: 'C:\\tools\\openspec.exe', args: ['validate', '--all', '--json'], verbatim: false,
    });
    expect(buildCommand('C:\\Program Files\\nodejs\\openspec.cmd', ['validate', 'harden-auth', '--json'], 'win32')).toEqual({
      command: 'cmd.exe',
      args: ['/d', '/s', '/c', '""C:\\Program Files\\nodejs\\openspec.cmd" validate harden-auth --json"'],
      verbatim: true,
    });
    expect(buildCommand('/usr/local/bin/openspec', ['--version'], 'linux')).toEqual({ command: '/usr/local/bin/openspec', args: ['--version'], verbatim: false });
  });

  it('refuses arguments cmd.exe would interpret', () => {
    for (const bad of ['a&b', 'x|y', '%PATH%', 'q"uote', 'a^b', 'line\nbreak']) expect(() => quoteCmdArg(bad)).toThrow(/Refusing/);
    expect(quoteCmdArg('plain')).toBe('plain');
    expect(quoteCmdArg('with space')).toBe('"with space"');
  });

  it('prefers the .exe, then a .cmd shim, from `where` (never the extensionless sh shim)', () => {
    const where = ['C:\\npm\\openspec', 'C:\\npm\\openspec.cmd', 'C:\\bin\\openspec.exe', ''];
    expect(pickBinary(where, 'win32')).toBe('C:\\bin\\openspec.exe');
    expect(pickBinary(where.filter((line) => !line.endsWith('.exe')), 'win32')).toBe('C:\\npm\\openspec.cmd');
    expect(pickBinary(['C:\\npm\\openspec'], 'win32')).toBeNull();
    expect(pickBinary(['/usr/bin/openspec'], 'linux')).toBe('/usr/bin/openspec');
  });
});

describe('parsing the captured CLI 2.3 output', () => {
  it('reads versions from --version and version --json', () => {
    expect(parseVersion('2.3.0\n')).toBe('2.3.0');
    expect(parseVersion(capture('version.json'))).toBe('2.3.0');
    expect(parseVersion('no version here')).toBeNull();
  });

  it('reads validate --all: items, issues and totals', () => {
    const report = parseValidation(capture('validate-all.json'))!;
    expect(report.totals).toEqual({ items: 4, passed: 3, failed: 1 });
    expect(report.items.map((item) => [item.id, item.type, item.valid])).toEqual([
      ['add-dark-mode', 'change', true], ['auth', 'spec', true], ['harden-auth', 'change', false], ['profile', 'spec', true],
    ]);
    const harden = report.items.find((item) => item.id === 'harden-auth')!;
    expect(harden.issues).toHaveLength(1);
    expect(harden.issues[0]).toMatchObject({ level: 'ERROR', path: 'auth/spec.md' });
    expect(harden.issues[0]!.message).toMatch(/omits scenario/);
  });

  it('reads a single-change validate and tolerates noise around the JSON', () => {
    const report = parseValidation(`warning: something\n${capture('validate-harden-auth.json')}\n`)!;
    expect(report.totals).toEqual({ items: 1, passed: 0, failed: 1 });
    expect(parseValidation('not json')).toBeNull();
    expect(parseValidation('{"nope": true}')).toBeNull();
    expect(extractJson('{ broken')).toBeNull();
  });

  it('computes totals when the summary is missing', () => {
    expect(parseValidation('{"items":[{"id":"a","valid":true},{"id":"b","valid":false,"issues":[{"message":"m"}]}]}')!.totals).toEqual({ items: 2, passed: 1, failed: 1 });
  });

  it('reads doctor', () => {
    expect(parseDoctor(capture('doctor.json'))).toEqual({ healthy: true, root: '<ROOT>', source: 'nearest', storeId: null, issues: [] });
    expect(parseDoctor('{"root":{"healthy":false,"status":[{"level":"ERROR","message":"bad config"}]},"status":["x"]}')).toMatchObject({ healthy: false, issues: ['ERROR: bad config', 'x'] });
  });
});

describe('OpenSpecCli', () => {
  it('locates the binary with where, probes the version once and caches it', async () => {
    const calls: Call[] = [];
    const runner = fakeRunner({ 'where openspec': { stdout: 'C:\\npm\\openspec\r\nC:\\npm\\openspec.cmd\r\n' }, '--version': { stdout: '2.3.0\n' } }, calls);
    const cli = new OpenSpecCli({ runner, platform: 'win32', override: null });
    expect(cli.cached).toBeNull();
    expect(await cli.info()).toEqual({ found: true, version: '2.3.0', path: 'C:\\npm\\openspec.cmd', error: null });
    await cli.info();
    expect(calls.map((call) => call.command)).toEqual(['where', 'cmd.exe']);
    expect(calls[1]!.options.windowsVerbatimArguments).toBe(true);
    expect(cli.cached?.version).toBe('2.3.0');
  });

  it('prefers the configured path, and reports a missing CLI with the install command', async () => {
    const calls: Call[] = [];
    const configured = new OpenSpecCli({ runner: fakeRunner({ '--version': { stdout: '2.3.1' } }, calls), platform: 'win32', configured: () => 'D:\\os\\openspec.exe', override: null });
    expect((await configured.info()).path).toBe('D:\\os\\openspec.exe');
    expect(calls[0]!.command).toBe('D:\\os\\openspec.exe');

    const absent = new OpenSpecCli({ runner: fakeRunner({ 'where openspec': { code: 1, stderr: 'INFO: Could not find files' } }), platform: 'win32', override: null });
    expect(await absent.info()).toMatchObject({ found: false, path: null });
    const report = await absent.validate('C:\\store');
    expect(report).toMatchObject({ ok: false, items: [], install: 'npm install -g @fission-ai/openspec@latest' });
    expect(report.error).toMatch(/not found/);

    const disabled = new OpenSpecCli({ runner: fakeRunner({}), override: 'none' });
    expect((await disabled.info()).found).toBe(false);
  });

  it('runs validate in the root and parses it even when the CLI exits 1', async () => {
    const calls: Call[] = [];
    const runner = fakeRunner({
      '--version': { stdout: '2.3.0' },
      'validate harden-auth': { code: 1, stdout: capture('validate-harden-auth.json') },
      'validate --all': { code: 1, stdout: capture('validate-all.json') },
    }, calls);
    const cli = new OpenSpecCli({ runner, platform: 'win32', override: 'C:\\os\\openspec.exe' });
    const one = await cli.validate('C:\\store', 'harden-auth');
    expect(one).toMatchObject({ ok: false, change: 'harden-auth', totals: { failed: 1 }, error: null });
    expect(calls.at(-1)).toMatchObject({ command: 'C:\\os\\openspec.exe', args: ['validate', 'harden-auth', '--type', 'change', '--json', '--no-interactive'], options: { cwd: 'C:\\store' } });
    const all = await cli.validate('C:\\store');
    expect(all.items).toHaveLength(4);
    expect((await cli.validate('C:\\store', 'bad & name')).error).toMatch(/Invalid change/);
  });

  it('surfaces CLI errors instead of showing an empty report', async () => {
    const cli = new OpenSpecCli({
      runner: fakeRunner({ '--version': { stdout: '2.3.0' }, validate: { code: 2, stderr: 'EACCES: TEMP is not writable' }, doctor: { code: 1, stdout: '' } }),
      override: '/bin/openspec',
      platform: 'linux',
    });
    expect((await cli.validate('/store')).error).toMatch(/TEMP is not writable/);
    expect((await cli.doctor('/store')).error).toMatch(/doctor failed/);
  });

  it('reports a binary that does not answer --version', async () => {
    const cli = new OpenSpecCli({ runner: fakeRunner({ '--version': { code: 1, stderr: 'boom' } }), override: '/bin/openspec', platform: 'linux' });
    expect(await cli.info()).toEqual({ found: false, version: null, path: '/bin/openspec', error: 'boom' });
  });
});
