import { describe, expect, it } from 'vitest';
import { copilotVersion, explainCopilotFailure, pickWhichResult } from '../src/copilot/host.js';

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
