import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OpenSpecCliInfo } from '@howlness/protocol';
import type { ExecOptions, ExecResult } from '../../src/exec.js';
import { OpenSpecCli, type Runner } from '../../src/features/openspec/cli.js';
import {
  detectStoreVersion,
  fingerprintOf,
  INIT_ARGS,
  NPM_VIEW_ARGS,
  OpenSpecVersionService,
  parseAvailableVersions,
  parseVersionInfo,
  skillHashes,
  storeSkillInfo,
  updateStoreArgs,
  type StoreSkillInfo,
  type VersionTools,
} from '../../src/features/openspec/versions.js';
import { tempDir } from '../helpers/tmp.js';
import { capture } from './fixtures.js';

const UPDATE_JSON = JSON.stringify({ version: '2.3.0', update: { status: 'available', latest: '2.4.0', command: 'npm install -g @fission-ai/openspec@latest' } });

let dirs: string[] = [];
const dir = (prefix = 'openspec-versions-') => {
  const made = tempDir(prefix);
  dirs.push(made);
  return made;
};
beforeEach(() => {
  dirs = [];
});
afterEach(() => {
  for (const item of dirs) fs.rmSync(item, { recursive: true, force: true });
});

/** Writes `files` (`relative path: text`) under `root`. */
const write = (root: string, files: Record<string, string>) => {
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return root;
};

const ROUTER_SKILLS = {
  '.github/skills/openspec/SKILL.md': '---\nname: openspec\n---\nRoute.\n',
  '.github/skills/openspec-propose/SKILL.md': '---\nname: openspec-propose\n---\nPropose.\n',
};

describe('parsing the CLI and npm', () => {
  it('reads `openspec version --json --check` without an update', () => {
    expect(parseVersionInfo(capture('version.json'))).toEqual({ version: '2.3.0', latest: null, updateAvailable: false, command: null, canUpdate: false, error: null });
  });

  it('reads an available update, runnable only when the app knows its command', () => {
    expect(parseVersionInfo(`warning\n${UPDATE_JSON}`)).toEqual({
      version: '2.3.0', latest: '2.4.0', updateAvailable: true, command: 'npm install -g @fission-ai/openspec@latest', canUpdate: true, error: null,
    });
    const other = parseVersionInfo(JSON.stringify({ version: '2.3.0', update: { status: 'available', latest: '2.4.0', command: 'brew upgrade openspec' } }));
    expect(other).toMatchObject({ updateAvailable: true, command: 'brew upgrade openspec', canUpdate: false });
    expect(parseVersionInfo('boom: not found')).toMatchObject({ version: null, updateAvailable: false, canUpdate: false, error: 'boom: not found' });
    expect(parseVersionInfo('   ').error).toBe('openspec printed no JSON');
  });

  it('keeps the stable npm versions, newest first', () => {
    expect(parseAvailableVersions('["1.9.0","2.0.0","2.3.0-beta.1","2.10.0","2.3.0",3]')).toEqual(['2.10.0', '2.3.0', '2.0.0', '1.9.0']);
    expect(parseAvailableVersions('"2.3.0"')).toEqual(['2.3.0']);
    expect(parseAvailableVersions('npm ERR!')).toEqual([]);
  });

  it('builds the store update command only for a plain version', () => {
    expect(updateStoreArgs('2.3.0')).toEqual(['--yes', '@fission-ai/openspec@2.3.0', 'update']);
    for (const bad of ['2.3', 'latest', '2.3.0 && x', '2.3.0-beta.1', 3, null]) expect(() => updateStoreArgs(bad), String(bad)).toThrow('The version must look like 2.3.0');
  });
});

describe('the store\'s skills', () => {
  it('reads the generatedBy versions of OpenSpec skills only', () => {
    const root = write(dir(), {
      '.github/skills/openspec-propose/SKILL.md': '---\nmetadata:\n  generatedBy: "2.1.0"\n---\n',
      '.claude/skills/openspec-apply-change/SKILL.md': '---\nmetadata:\n  generatedBy: 2.0.5\n---\n',
      '.claude/skills/my-skill/SKILL.md': 'generatedBy: 9.9.9\n',
      '.codex/skills/openspec-empty/notes.md': 'no SKILL.md here',
    });
    const info = storeSkillInfo(root);
    expect(info).toMatchObject({ version: '2.1.0', versions: ['2.0.5', '2.1.0'], router: false, hasSkills: true });
    expect(info.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('sees the router skill of 2.2.0+, and nothing in a folder without skills', () => {
    expect(storeSkillInfo(write(dir(), ROUTER_SKILLS))).toMatchObject({ version: null, versions: [], router: true, hasSkills: true });
    expect(storeSkillInfo(dir())).toEqual({ version: null, versions: [], router: false, hasSkills: false, fingerprint: null });
  });

  it('fingerprints the skill files, ignoring line endings', () => {
    const root = write(dir(), ROUTER_SKILLS);
    const first = storeSkillInfo(root).fingerprint;
    write(root, { '.github/skills/openspec/SKILL.md': '---\r\nname: openspec\r\n---\r\nRoute.\r\n' });
    expect(storeSkillInfo(root).fingerprint).toBe(first);
    write(root, { '.github/skills/openspec/SKILL.md': '---\nname: openspec\n---\nRoute differently.\n' });
    expect(storeSkillInfo(root).fingerprint).not.toBe(first);
    expect(fingerprintOf({})).toBeNull();
  });
});

describe('detectStoreVersion', () => {
  const never = {
    cliVersion: async (): Promise<string | null> => { throw new Error('not asked'); },
    referenceHashes: async () => { throw new Error('not asked'); },
  };

  it('trusts the skills\' own version first, and knows nothing without skills', async () => {
    const info: StoreSkillInfo = { version: '2.1.0', versions: ['2.1.0'], router: false, hasSkills: true, fingerprint: 'f' };
    expect(await detectStoreVersion(dir(), info, null, never)).toEqual({ version: '2.1.0', source: 'skills' });
    const none = storeSkillInfo(dir());
    expect(await detectStoreVersion(dir(), none, { version: '2.0.0', fingerprint: null }, never)).toEqual({ version: null, source: null });
  });

  it('uses the recorded version while the skill files are the ones it was recorded for', async () => {
    const root = write(dir(), ROUTER_SKILLS);
    const info = storeSkillInfo(root);
    expect(await detectStoreVersion(root, info, { version: '2.2.1', fingerprint: info.fingerprint }, never)).toEqual({ version: '2.2.1', source: 'recorded' });
  });

  it('takes the CLI\'s version when its reference skills match, and asks to record it', async () => {
    const root = write(dir(), ROUTER_SKILLS);
    const info = storeSkillInfo(root);
    const asked: string[] = [];
    const found = await detectStoreVersion(root, info, { version: '2.2.0', fingerprint: 'old' }, {
      cliVersion: async () => '2.3.0',
      referenceHashes: async (version) => { asked.push(version); return skillHashes(root); },
    });
    expect(found).toEqual({ version: '2.3.0', source: 'cli', record: { version: '2.3.0', fingerprint: info.fingerprint } });
    expect(asked).toEqual(['2.3.0']);
  });

  it('falls back to an old record without fingerprint, then to the router minimum, then to nothing', async () => {
    const root = write(dir(), ROUTER_SKILLS);
    const other = write(dir(), { '.github/skills/openspec/SKILL.md': 'other' });
    const mismatch = { cliVersion: async () => '2.3.0', referenceHashes: async () => skillHashes(other) };
    const info = storeSkillInfo(root);
    expect(await detectStoreVersion(root, info, { version: '2.2.1', fingerprint: null }, mismatch)).toEqual({ version: '2.2.1', source: 'recorded' });
    expect(await detectStoreVersion(root, info, null, mismatch)).toEqual({ version: '2.2.0', minimum: true, source: 'router' });
    const noCli = { cliVersion: async () => null, referenceHashes: async () => null };
    expect(await detectStoreVersion(root, info, null, noCli)).toEqual({ version: '2.2.0', minimum: true, source: 'router' });
    const plain = write(dir(), { '.github/skills/openspec-propose/SKILL.md': 'no version' });
    expect(await detectStoreVersion(plain, storeSkillInfo(plain), null, noCli)).toEqual({ version: null, source: null });
  });
});

interface ToolCall {
  tool: 'info' | 'exec' | 'run';
  bin?: string;
  args?: string[];
  options?: ExecOptions;
  refresh?: boolean;
}

const ok = (stdout = '', extra: Partial<ExecResult> = {}): ExecResult => ({ code: 0, stdout, stderr: '', ...extra });
const CLI_230: OpenSpecCliInfo = { found: true, version: '2.3.0', path: 'x', error: null };

/** Fake CLI and npm: every call is recorded; nothing is ever spawned. */
function fakeTools(answers: {
  info?: OpenSpecCliInfo;
  exec?: (args: string[], options?: ExecOptions) => ExecResult | null;
  run?: (bin: string, args: string[], options: ExecOptions) => ExecResult;
} = {}): { tools: VersionTools; calls: ToolCall[] } {
  const calls: ToolCall[] = [];
  const tools: VersionTools = {
    info: async (refresh) => {
      calls.push({ tool: 'info', refresh: refresh === true });
      return answers.info ?? CLI_230;
    },
    exec: async (args, options) => {
      calls.push({ tool: 'exec', args, options });
      return answers.exec ? answers.exec(args, options) : ok(UPDATE_JSON);
    },
    run: async (bin, args, options) => {
      calls.push({ tool: 'run', bin, args, options });
      return answers.run ? answers.run(bin, args, options) : ok('["2.2.0","2.3.0","2.4.0"]');
    },
  };
  return { tools, calls };
}

const statusOf = async (promise: Promise<unknown>): Promise<{ status?: number; message: string } | null> =>
  promise.then(() => null, (error: { status?: number; message: string }) => ({ status: error.status, message: error.message }));

describe('OpenSpecVersionService', () => {
  let data = '';
  let file = '';
  beforeEach(() => {
    data = dir('openspec-versions-data-');
    file = path.join(data, 'store-versions.json');
  });
  const service = (tools: VersionTools) => new OpenSpecVersionService(tools, { file: () => file, tmpdir: () => data });
  const recorded = () => Object.values(JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>);

  it('reports a store behind the CLI, without running anything', async () => {
    const root = write(dir(), { '.github/skills/openspec-propose/SKILL.md': 'generatedBy: "2.1.0"\n' });
    const { tools, calls } = fakeTools();
    const versions = await service(tools).versions(root);
    expect(versions).toEqual({
      cli: CLI_230,
      store: { version: '2.1.0', minimum: false, source: 'skills', versions: ['2.1.0'], router: false, hasSkills: true },
      behind: true,
    });
    expect(calls.map((call) => call.tool)).toEqual(['info']);
    const same = write(dir(), { '.github/skills/openspec-propose/SKILL.md': 'generatedBy: "2.3.0"\n' });
    expect((await service(tools).versions(same)).behind).toBe(false);
  });

  it('identifies a 2.2.0+ store by the CLI\'s own init output, outside the repo, and records it', async () => {
    const root = write(dir(), ROUTER_SKILLS);
    const { tools, calls } = fakeTools({
      exec: (args, options) => {
        write(options!.cwd!, ROUTER_SKILLS);
        return ok();
      },
    });
    const versions = await service(tools).versions(root);
    expect(versions.store).toMatchObject({ version: '2.3.0', source: 'cli', minimum: false, router: true });
    expect(versions.behind).toBe(false);
    const init = calls.find((call) => call.tool === 'exec')!;
    expect(init.args).toEqual(INIT_ARGS);
    expect(path.dirname(init.options!.cwd!)).toBe(data);
    expect(fs.existsSync(init.options!.cwd!)).toBe(false);
    expect(recorded()).toEqual([{ version: '2.3.0', fingerprint: storeSkillInfo(root).fingerprint }]);

    const again = fakeTools();
    expect((await service(again.tools).versions(root)).store).toMatchObject({ version: '2.3.0', source: 'recorded' });
    expect(again.calls.map((call) => call.tool)).toEqual(['info']);
  });

  it('checks the CLI and npm when asked, caching the npm versions', async () => {
    const { tools, calls } = fakeTools();
    const versions = service(tools);
    const result = await versions.check();
    expect(result).toEqual({
      cli: { version: '2.3.0', latest: '2.4.0', updateAvailable: true, command: 'npm install -g @fission-ai/openspec@latest', canUpdate: true, error: null },
      available: ['2.4.0', '2.3.0', '2.2.0'],
    });
    expect(calls.find((call) => call.tool === 'exec')!.args).toEqual(['version', '--json', '--check']);
    expect(calls.find((call) => call.tool === 'run')).toMatchObject({ bin: 'npm', args: NPM_VIEW_ARGS });
    await versions.check();
    expect(calls.filter((call) => call.tool === 'run')).toHaveLength(1);
    expect(calls.filter((call) => call.tool === 'exec')).toHaveLength(2);
  });

  it('reports a missing or failing CLI and an unreachable registry', async () => {
    const missing = fakeTools({ exec: () => null, run: () => ({ code: 1, stdout: '', stderr: 'ENOTFOUND' }) });
    expect(await service(missing.tools).check()).toEqual({
      cli: { version: null, latest: null, updateAvailable: false, command: null, canUpdate: false, error: 'The OpenSpec CLI was not found.' },
      available: [],
    });
    const failing = fakeTools({ exec: () => ({ code: 2, stdout: '', stderr: 'bad flag' }) });
    expect((await service(failing.tools).check()).cli.error).toBe('bad flag');
  });

  describe('updating the store', () => {
    it('refuses without a confirmation before running anything, and checks the version', async () => {
      const root = write(dir(), ROUTER_SKILLS);
      const { tools, calls } = fakeTools();
      expect(await statusOf(service(tools).updateStore(root, '2.3.0', false))).toMatchObject({ status: 409, message: expect.stringMatching(/Confirm the update first/) });
      expect(await statusOf(service(tools).updateStore(root, 'latest', true))).toMatchObject({ status: 400, message: 'The version must look like 2.3.0' });
      expect(calls).toEqual([]);
    });

    it('runs that version\'s own update through npx in the store and records the version', async () => {
      const root = write(dir(), ROUTER_SKILLS);
      const { tools, calls } = fakeTools({ run: () => ok('Updated 2 skills\n') });
      const result = await service(tools).updateStore(root, '2.3.0', true);
      expect(calls[0]).toEqual({ tool: 'run', bin: 'npx', args: ['--yes', '@fission-ai/openspec@2.3.0', 'update'], options: { cwd: root, timeoutMs: 300_000 } });
      expect(result).toMatchObject({ ok: true, output: 'Updated 2 skills', versions: { store: { version: '2.3.0', source: 'recorded' } } });
      expect(recorded()).toEqual([{ version: '2.3.0', fingerprint: storeSkillInfo(root).fingerprint }]);
    });

    it('fails with 500 and the output when the update fails', async () => {
      const root = write(dir(), ROUTER_SKILLS);
      const { tools } = fakeTools({ run: () => ({ code: 1, stdout: '', stderr: 'npm ERR! boom' }) });
      expect(await statusOf(service(tools).updateStore(root, '2.3.0', true))).toEqual({ status: 500, message: 'The update failed: npm ERR! boom' });
      expect(fs.existsSync(file)).toBe(false);
    });
  });

  describe('updating the CLI', () => {
    it('refuses without a confirmation before running anything', async () => {
      const { tools, calls } = fakeTools();
      expect(await statusOf(service(tools).updateCli(dir(), false))).toMatchObject({ status: 409, message: expect.stringMatching(/Confirm the update first/) });
      expect(calls).toEqual([]);
    });

    it('does nothing when the CLI is up to date', async () => {
      const { tools, calls } = fakeTools({ exec: () => ok(capture('version.json')) });
      expect(await service(tools).updateCli(dir(), true)).toMatchObject({ ok: true, output: 'OpenSpec is already up to date.' });
      expect(calls.filter((call) => call.tool === 'run')).toEqual([]);
      expect(calls.some((call) => call.refresh)).toBe(false);
    });

    it('refuses a command it does not know, and a CLI it cannot check', async () => {
      const brew = fakeTools({ exec: () => ok(JSON.stringify({ version: '2.3.0', update: { status: 'available', latest: '2.4.0', command: 'brew upgrade openspec' } })) });
      expect(await statusOf(service(brew.tools).updateCli(dir(), true))).toEqual({
        status: 400, message: 'howlness cannot run this update by itself. Run it yourself: brew upgrade openspec',
      });
      expect(brew.calls.filter((call) => call.tool === 'run')).toEqual([]);
      const missing = fakeTools({ exec: () => null });
      expect(await statusOf(service(missing.tools).updateCli(dir(), true))).toEqual({ status: 400, message: 'The OpenSpec CLI was not found.' });
    });

    it('runs the npm command the CLI names, then probes the CLI again', async () => {
      const { tools, calls } = fakeTools({ run: () => ok('added 1 package') });
      const result = await service(tools).updateCli(dir(), true);
      expect(result).toMatchObject({ ok: true, output: 'added 1 package' });
      const order = calls.map((call) => (call.tool === 'info' ? `info${call.refresh ? '(true)' : ''}` : `${call.tool} ${call.bin ?? 'openspec'} ${call.args!.join(' ')}`));
      expect(order.slice(0, 3)).toEqual([
        'exec openspec version --json --check',
        'run npm install -g @fission-ai/openspec@latest',
        'info(true)',
      ]);
    });

    it('fails with 500 when the update command fails', async () => {
      const { tools, calls } = fakeTools({ run: () => ({ code: 1, stdout: '', stderr: 'EACCES' }) });
      expect(await statusOf(service(tools).updateCli(dir(), true))).toEqual({ status: 500, message: 'The update failed: EACCES' });
      expect(calls.some((call) => call.refresh)).toBe(false);
    });
  });
});

describe('OpenSpecCli for npm and npx', () => {
  const recordingRunner = (calls: Array<{ command: string; args: string[]; options: ExecOptions }>): Runner => async (command, args, options) => {
    calls.push({ command, args, options });
    return ok(args.includes('--version') ? '2.3.0\n' : 'done');
  };

  it('runs npx through cmd.exe as a .cmd shim on Windows', async () => {
    const calls: Array<{ command: string; args: string[]; options: ExecOptions }> = [];
    const cli = new OpenSpecCli({ platform: 'win32', runner: recordingRunner(calls), override: 'C:/x/openspec.exe' });
    const args = ['--yes', '@fission-ai/openspec@2.3.0', 'update'];
    expect(cli.command('npx', args)).toEqual({ command: 'cmd.exe', args: ['/d', '/s', '/c', '"npx.cmd --yes @fission-ai/openspec@2.3.0 update"'], verbatim: true });
    expect(cli.command('C:/x/npm.exe', ['-v'])).toEqual({ command: 'C:/x/npm.exe', args: ['-v'], verbatim: false });
    await cli.run('npx', args, { cwd: 'C:/store' });
    expect(calls).toEqual([{ command: 'cmd.exe', args: ['/d', '/s', '/c', '"npx.cmd --yes @fission-ai/openspec@2.3.0 update"'], options: { cwd: 'C:/store', windowsVerbatimArguments: true } }]);
  });

  it('runs npx directly elsewhere', () => {
    const cli = new OpenSpecCli({ platform: 'linux', runner: recordingRunner([]), override: '/usr/bin/openspec' });
    expect(cli.command('npx', ['--yes', '@fission-ai/openspec@2.3.0', 'update'])).toEqual({ command: 'npx', args: ['--yes', '@fission-ai/openspec@2.3.0', 'update'], verbatim: false });
  });

  it('execs the located CLI, and returns null without one', async () => {
    const calls: Array<{ command: string; args: string[]; options: ExecOptions }> = [];
    const cli = new OpenSpecCli({ platform: 'win32', runner: recordingRunner(calls), override: 'C:/x/openspec.exe' });
    expect(await cli.exec(['archive', 'harden-auth', '--json', '-y'], { cwd: 'C:/store' })).toMatchObject({ code: 0, stdout: 'done' });
    expect(calls.at(-1)).toEqual({ command: 'C:/x/openspec.exe', args: ['archive', 'harden-auth', '--json', '-y'], options: { timeoutMs: 90_000, cwd: 'C:/store', windowsVerbatimArguments: undefined } });
    const none = new OpenSpecCli({ platform: 'linux', runner: recordingRunner([]), override: 'none' });
    expect(await none.exec(['archive', 'x'])).toBeNull();
  });
});
