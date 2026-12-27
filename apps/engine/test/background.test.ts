import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BackgroundCommand } from '@howlness/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackgroundCommands, endedNotice, MAX_BACKGROUND_COMMANDS, outputTail, plainOutput, type RunShell } from '../src/background.js';
import { isAppNotification } from '../src/coordination.js';
import { permissionExtension } from '../src/pi/permissions.js';
import { runBackgroundShell } from '../src/pi/background-shell.js';
import { classify } from '../src/policy.js';
import { presetToolList } from '../src/sessions.js';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-bg-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

/** A shell whose commands end when the test says so, or when they are killed. */
function fakeShell() {
  const running: Array<{ command: string; print: (text: string) => void; exit: (code: number) => void }> = [];
  const run: RunShell = (command, _cwd, { onData, signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')));
    running.push({ command, print: (text) => onData(Buffer.from(text)), exit: (exitCode) => resolve({ exitCode }) });
  });
  return { run, running };
}

function setup(run: RunShell) {
  const changed = vi.fn();
  const ended = vi.fn<(sessionId: string, command: BackgroundCommand) => void>();
  return { changed, ended, commands: new BackgroundCommands({ run, dir, changed, ended }) };
}

describe('background commands', () => {
  it('keeps running after the call that started it, and says when it ended', async () => {
    const shell = fakeShell();
    const { commands, ended } = setup(shell.run);
    const info = commands.start('s1', dir, { command: 'npm test', name: 'Tests' });
    await commands.settle(info.id, 5);
    expect(info.state).toBe('running');
    shell.running[0]!.print('\u001b[32m1 passed\u001b[0m\n');
    expect(commands.output(info.id)).toBe('1 passed\n');
    shell.running[0]!.exit(1);
    await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce());
    expect(info).toMatchObject({ state: 'failed', exitCode: 1, lastLine: '1 passed' });
    expect(endedNotice(info)).toContain('failed with exit code 1');
    expect(isAppNotification(endedNotice(info))).toBe(true);
    // Read from disk now that the process is gone.
    expect(commands.output(info.id)).toBe('1 passed\n');
    expect(commands.running('s1')).toBe(0);
  });

  it('leaves an end the starting call saw to that call, but not one after its turn was stopped', async () => {
    const shell = fakeShell();
    const { commands, ended } = setup(shell.run);
    const quick = commands.start('s1', dir, { command: 'false', name: 'Quick' });
    const watched = commands.settle(quick.id, 5000);
    await vi.waitFor(() => expect(shell.running).toHaveLength(1));
    shell.running[0]!.exit(2);
    await watched;
    expect(quick.state).toBe('failed');
    expect(ended).not.toHaveBeenCalled();

    const turn = new AbortController();
    const slow = commands.start('s1', dir, { command: 'sleep', name: 'Slow' });
    const settling = commands.settle(slow.id, 5000, turn.signal);
    turn.abort();
    await settling;
    expect(slow.state).toBe('running');
    shell.running[1]!.exit(0);
    await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce());
  });

  it('tells the agent about a stop by the user, not about its own or the app\'s', async () => {
    const shell = fakeShell();
    const { commands, ended } = setup(shell.run);
    const start = async (name: string) => {
      const info = commands.start('s1', dir, { command: name, name });
      await commands.settle(info.id, 1);
      return info;
    };
    const [mine, theirs, closing] = [await start('a'), await start('b'), await start('c')];
    await commands.stop(mine.id, 'agent');
    await commands.stop(theirs.id, 'user');
    await commands.close();
    expect([mine.state, theirs.state, closing.state]).toEqual(['stopped', 'stopped', 'interrupted']);
    expect(ended.mock.calls.map(([, command]) => command.name)).toEqual(['b']);
    expect(await commands.stop(mine.id, 'user')).toBe(false);
  });

  it('limits how many one session runs', () => {
    const { commands } = setup(fakeShell().run);
    for (let index = 0; index < MAX_BACKGROUND_COMMANDS; index += 1) commands.start('s1', dir, { command: 'x', name: 'x' });
    expect(() => commands.start('s1', dir, { command: 'x', name: 'x' })).toThrow(/already running/);
    expect(() => commands.start('s2', dir, { command: 'x', name: 'x' })).not.toThrow();
  });

  it('runs a real command in the agent\'s shell and kills it with what it started', async () => {
    const { commands } = setup(runBackgroundShell);
    const info = commands.start('s1', dir, { command: 'echo ready; sleep 60; echo never', name: 'Server' });
    await vi.waitFor(() => expect(commands.output(info.id)).toContain('ready'), { timeout: 60_000 });
    await commands.stop(info.id, 'user');
    expect(info.state).toBe('stopped');
    expect(commands.output(info.id)).not.toContain('never');
    // Loading the PI SDK and starting a shell take long while the whole suite runs.
  }, 90_000);
});

describe('background output', () => {
  it('drops colour codes and keeps the last version of a rewritten line', () => {
    expect(plainOutput('\u001b[1mBuild\u001b[0m\r\n10%\r50%\r100%\ndone')).toBe('Build\n100%\ndone');
  });
  it('says how many lines came before the tail', () => {
    expect(outputTail('a\nb\nc\n', 2)).toBe('[1 earlier lines not shown]\nb\nc');
    expect(outputTail('a\nb\n', 5)).toBe('a\nb');
  });
});

describe('a background command is gated as a shell command', () => {
  const policy = { mode: 'safe' as const, denyPatterns: ['git push'], alwaysAllow: [] as string[] };
  async function call(input: Record<string, unknown>, answer: 'allow_once' | 'deny' = 'allow_once') {
    const handlers = new Map<string, (event: unknown) => Promise<unknown>>();
    const request = vi.fn(async () => answer);
    const shellTimeout = vi.fn((name: string) => (name === 'bash' ? 60 : null));
    void permissionExtension({
      runId: () => 'r', policy, classify: (name, args) => classify(name, args, policy, new Set()), request, shellTimeout,
    })({ on: (name: string, handler: never) => handlers.set(name, handler) } as never);
    const result = await handlers.get('tool_call')!({ toolName: 'start_command', toolCallId: 'c', input });
    return { result, request, input };
  }
  it('asks like bash, saying it runs in the background, and gets no time limit', async () => {
    const { result, request, input } = await call({ command: 'npm run dev', name: 'Dev server' });
    expect(result).toBeUndefined();
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ toolName: 'bash', title: 'In the background: npm run dev' }));
    expect(input).not.toHaveProperty('timeout');
  });
  it('honours the deny list', async () => {
    const { result, request } = await call({ command: 'git push origin main', name: 'Push' });
    expect(result).toMatchObject({ block: true });
    expect(request).not.toHaveBeenCalled();
  });
  it('comes with bash in an agent\'s tool list, and only then', () => {
    const preset = (tools: string[]) => ({ id: 'x', name: 'X', tools }) as never;
    expect(presetToolList(preset(['read', 'bash']), false)).toEqual(expect.arrayContaining(['start_command', 'read_command', 'stop_command']));
    expect(presetToolList(preset(['read']), false)).toEqual(['read']);
  });
});
