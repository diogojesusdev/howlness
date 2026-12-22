import { describe, expect, it } from 'vitest';
import { adoptShellPath, mergePath, pathBetweenMarks, readShellPath } from '../src/shell-path.js';

describe('the PATH of the user\'s shell', () => {
  it('puts the shell\'s folders first and keeps the ones only the engine had', () => {
    expect(mergePath('/n/bin:/usr/bin', '/usr/bin:/app/bin')).toBe('/n/bin:/usr/bin:/app/bin');
    expect(mergePath('/a::/a', '')).toBe('/a');
  });

  it('reads only what is between the marks', () => {
    expect(pathBetweenMarks('welcome!\n__howlness_path__/a:/b__howlness_path__bye')).toBe('/a:/b');
    expect(pathBetweenMarks('__howlness_path__/a:/b')).toBeNull();
    expect(pathBetweenMarks('nothing')).toBeNull();
  });

  it('leaves Windows alone', async () => {
    const env = { PATH: 'C:\\x', SHELL: '/bin/zsh' };
    await adoptShellPath(env, 'win32');
    expect(env.PATH).toBe('C:\\x');
  });

  it.skipIf(process.platform === 'win32')('asks a real shell, and gives up on one that does not exist', async () => {
    expect(await readShellPath('/bin/sh')).toContain('/');
    expect(await readShellPath('/no/such/shell')).toBeNull();
  });
});
