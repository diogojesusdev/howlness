import { describe, expect, it } from 'vitest';
import { forThisComputer } from '../src/platform-command.js';

const mac = (command: string, pwsh = true) => forThisComputer(command, 'darwin', () => pwsh);

describe('a command written on Windows', () => {
  it('is left alone on Windows', () => {
    expect(forThisComputer('powershell -File .\\start.ps1', 'win32', () => false)).toEqual({ command: 'powershell -File .\\start.ps1' });
  });

  it('runs a PowerShell script through pwsh', () => {
    expect(mac('./start.ps1 -Force')).toEqual({ command: 'pwsh -NoProfile -File ./start.ps1 -Force' });
    expect(mac('& "C:\\my env\\start.ps1"')).toEqual({ command: 'pwsh -NoProfile -File "C:/my env/start.ps1"' });
    expect(mac('powershell.exe -ExecutionPolicy Bypass -File scripts\\start.ps1')).toEqual({ command: 'pwsh -ExecutionPolicy Bypass -File scripts/start.ps1' });
    expect(mac('pwsh -c "Get-Date"')).toEqual({ command: 'pwsh -c "Get-Date"' });
  });

  it('says how to get PowerShell when it is missing', () => {
    expect(mac('./start.ps1', false)).toEqual({ problem: expect.stringContaining('PowerShell') });
  });

  it('refuses what only Windows has', () => {
    for (const command of ['build.cmd', '.\\run.bat --x', 'cmd /c echo hi', 'taskkill /PID 1', '"C:\\Program Files\\x\\y.exe" go']) {
      expect(mac(command)).toEqual({ problem: expect.stringContaining('written for Windows') });
    }
  });

  it('leaves shell commands as they are', () => {
    for (const command of ['npm test', 'git log --format="%h"', 'echo a\\ b', 'sh ./start.sh', 'grep -r foo.ps1x .']) {
      expect(mac(command, false)).toEqual({ command });
    }
  });
});
