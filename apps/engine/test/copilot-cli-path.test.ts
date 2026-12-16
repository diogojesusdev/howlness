import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SettingsStore } from '../src/config.js';
import {
  CopilotHost,
  cleanCliPath,
  configuredPathProblem,
  copilotVersion,
  explainCopilotFailure,
  pickWhichResult,
} from '../src/copilot/host.js';

describe('manual CLI path', () => {
  const existing = (...files: string[]) => (candidate: string) => files.includes(candidate);

  it('removes quotes pasted with the path', () => {
    expect(cleanCliPath('  "C:\\Program Files\\copilot.exe" ')).toBe('C:\\Program Files\\copilot.exe');
    expect(cleanCliPath("'/usr/bin/copilot'")).toBe('/usr/bin/copilot');
    expect(cleanCliPath(null)).toBe('');
  });

  it('says when the path is missing, or has nothing runnable next to it', () => {
    expect(configuredPathProblem('C:\\gone\\copilot.exe', 'win32', existing())).toContain('does not exist');
    expect(configuredPathProblem('C:\\npm\\copilot', 'win32', existing('C:\\npm\\copilot'))).toContain('copilot.exe or copilot.cmd');
    expect(configuredPathProblem('C:\\npm\\copilot', 'win32', existing('C:\\npm\\copilot', 'C:\\npm\\copilot.cmd'))).toBeNull();
    expect(configuredPathProblem('/usr/bin/copilot', 'linux', existing('/usr/bin/copilot'))).toBeNull();
  });
});

describe('CopilotHost with a manual CLI path', () => {
  let dir: string;
  let configured: string | null;
  const saved = { ...process.env };
  const host = () => new CopilotHost({ settings: { get: () => ({ copilot: { path: configured } }) } as unknown as SettingsStore });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-copilot-path-'));
    configured = null;
    delete process.env.HOWLNESS_COPILOT_ACP_ENTRY;
    delete process.env.HOWLNESS_COPILOT_PATH;
    process.env.HOWLNESS_DATA_DIR = path.join(dir, 'data');
  });

  afterEach(async () => {
    process.env = { ...saved };
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reports a missing path instead of using another binary', async () => {
    configured = path.join(dir, 'nope', 'copilot.exe');
    const status = await host().status(true);
    expect(status.installed).toBe(false);
    expect(status.pathProblem).toContain('does not exist');
    expect(status.error).toBe(status.pathProblem);
  });

  it.skipIf(process.platform !== 'win32')('follows a changed path without a restart, and resolves the npm shim and quotes', async () => {
    const first = path.join(dir, 'first.cmd');
    const second = path.join(dir, 'second.cmd');
    fs.writeFileSync(first, '@echo 1.2.3\r\n');
    fs.writeFileSync(second, '@echo 4.5.6\r\n');
    fs.writeFileSync(path.join(dir, 'second'), '#!/bin/sh\n');
    const target = host();

    configured = first;
    const one = await target.status(true);
    expect(one).toMatchObject({ installed: true, path: first, version: '1.2.3', pathProblem: null });

    configured = `"${path.join(dir, 'second')}"`;
    const two = await target.status(true);
    expect(two).toMatchObject({ path: second, version: '4.5.6' });

    configured = path.join(dir, 'missing.cmd');
    expect((await target.status(true)).pathProblem).toContain('does not exist');
    expect((await target.runCli(['--version']))).toBeNull();
  });
});

describe('copilotVersion', () => {
  it('reads the version of a successful run', () => {
    expect(copilotVersion({ code: 0, stdout: 'GitHub Copilot CLI 1.0.127-2.\n', stderr: '' })).toBe('1.0.127-2');
  });

  it('does not report a failed run as a version', () => {
    expect(copilotVersion({ code: -1, stdout: '', stderr: 'spawn C:\\npm\\copilot ENOENT' })).toBeNull();
    expect(copilotVersion({ code: 1, stdout: '', stderr: 'The system cannot find the path specified.' })).toBeNull();
    expect(copilotVersion({ code: 0, stdout: 'something else', stderr: '' })).toBeNull();
  });
});

describe('explainCopilotFailure', () => {
  const exe = 'C:\\npm\\copilot';

  it('says what was found and what to do when the CLI cannot be launched', () => {
    const text = explainCopilotFailure(new Error(`spawn ${exe} ENOENT`), exe);
    expect(text).toContain(`at ${exe}`);
    expect(text).toContain('ENOENT');
    expect(text).toContain('copilot.exe or copilot.cmd');
  });

  it('keeps the exit code and the last line the CLI printed, without the raw stderr tail', () => {
    const text = explainCopilotFailure(new Error('the Copilot CLI exited with code 1\nnoise\n\u001b[31mauth store locked\u001b[0m'), exe);
    expect(text).toContain('exit code 1');
    expect(text).toContain('It said: auth store locked');
    expect(text).not.toContain('noise');
  });

  it('covers timeouts and falls back to the first line', () => {
    expect(explainCopilotFailure(new Error('Copilot CLI did not answer initialize within 60s'), exe)).toContain('did not answer in time');
    expect(explainCopilotFailure(new Error('boom\nmore'), null)).toBe('The Copilot CLI could not be used: boom');
  });
});

describe('pickWhichResult', () => {
  const existing = (...files: string[]) => (candidate: string) => files.includes(candidate);

  it('skips the extensionless npm shim `where` lists first', () => {
    const where = 'C:\\npm\\copilot\r\nC:\\npm\\copilot.cmd\r\n';
    expect(pickWhichResult(where, 'win32', existing('C:\\npm\\copilot', 'C:\\npm\\copilot.cmd'))).toBe('C:\\npm\\copilot.cmd');
  });

  it('falls back to a sibling when only the extensionless shim is listed', () => {
    expect(pickWhichResult('C:\\npm\\copilot\r\n', 'win32', existing('C:\\npm\\copilot', 'C:\\npm\\copilot.cmd'))).toBe('C:\\npm\\copilot.cmd');
    expect(pickWhichResult('C:\\npm\\copilot\r\n', 'win32', existing('C:\\npm\\copilot'))).toBeNull();
  });

  it('takes the first line elsewhere', () => {
    expect(pickWhichResult('/usr/bin/copilot\n', 'linux', existing('/usr/bin/copilot'))).toBe('/usr/bin/copilot');
  });
});
