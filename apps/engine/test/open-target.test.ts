import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findVsCode, vsCodePathProblem, vsCodeProgram } from '../src/open-target.js';

describe('the VS Code to open', () => {
  it('takes what the user typed, without the quotes of "Copy as path"', () => {
    expect(vsCodeProgram(' "C:\\Tools\\code.cmd" ', 'win32')).toBe('C:\\Tools\\code.cmd');
    expect(vsCodeProgram('/usr/local/bin/code', 'linux')).toBe('/usr/local/bin/code');
  });

  it('reads a Mac app as the command line tool inside it', () => {
    expect(vsCodeProgram('/Applications/Visual Studio Code.app/', 'darwin')).toBe('/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code');
  });

  it('reads Code.exe as the shim beside it, and another .exe as itself', () => {
    const shim = 'C:\\VS Code\\bin\\code.cmd';
    expect(vsCodeProgram('C:\\VS Code\\Code.exe', 'win32', (file) => file === shim)).toBe(shim);
    expect(vsCodeProgram('C:\\Other\\editor.exe', 'win32', () => false)).toBe('C:\\Other\\editor.exe');
  });

  it('says when there is nothing at the path', () => {
    expect(vsCodePathProblem(path.join('no', 'such', 'code'))).toMatch(/no program/);
    expect(vsCodePathProblem(process.execPath)).toBeNull();
  });

  it('finds the Mac app when "code" is not on PATH', () => {
    const inApp = '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code';
    expect(findVsCode('darwin', () => null, (file) => file === inApp, '/Users/a')).toBe(inApp);
    expect(findVsCode('darwin', () => '/opt/homebrew/bin/code', () => true)).toBe('/opt/homebrew/bin/code');
    expect(findVsCode('darwin', () => null, () => false)).toBe('code');
    expect(findVsCode('win32', () => null, () => true)).toBe('code');
  });
});
