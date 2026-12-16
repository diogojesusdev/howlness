import { describe, expect, it } from 'vitest';
import { copilotVersion, pickWhichResult } from '../src/copilot/host.js';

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
