import { describe, expect, it } from 'vitest';
import { buildCommand, pickBinary, quoteCmdArg, resolveExecutable } from '../src/command.js';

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

describe('resolveExecutable', () => {
  const existing = (...files: string[]) => (candidate: string) => files.includes(candidate);

  it('turns the extensionless npm shim into its .exe, then .cmd sibling', () => {
    expect(resolveExecutable('C:\\npm\\copilot', 'win32', existing('C:\\npm\\copilot', 'C:\\npm\\copilot.cmd'))).toBe('C:\\npm\\copilot.cmd');
    expect(resolveExecutable('C:\\npm\\copilot', 'win32', existing('C:\\npm\\copilot', 'C:\\npm\\copilot.cmd', 'C:\\npm\\copilot.exe'))).toBe('C:\\npm\\copilot.exe');
    expect(resolveExecutable('C:\\npm\\copilot', 'win32', existing('C:\\npm\\copilot'))).toBeNull();
  });

  it('keeps a path that already names a runnable file, and needs it to exist', () => {
    expect(resolveExecutable('C:\\npm\\copilot.cmd', 'win32', existing('C:\\npm\\copilot.cmd'))).toBe('C:\\npm\\copilot.cmd');
    expect(resolveExecutable('C:\\npm\\copilot.cmd', 'win32', existing())).toBeNull();
    expect(resolveExecutable('/usr/bin/copilot', 'linux', existing('/usr/bin/copilot'))).toBe('/usr/bin/copilot');
  });
});
