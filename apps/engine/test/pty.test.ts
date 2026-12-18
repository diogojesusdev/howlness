import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { TerminalServerMessage } from '@howlness/protocol';
import type { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { detectShells, ensureSpawnHelperExecutable, TerminalManager, terminalSupported } from '../src/pty.js';

/** Just enough of a `ws` socket for the manager: it sends JSON and listens for messages and close. */
class FakeSocket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  received: TerminalServerMessage[] = [];
  closed: number | null = null;
  send(payload: string): void {
    this.received.push(JSON.parse(payload) as TerminalServerMessage);
  }
  close(code: number): void {
    this.closed = code;
    this.readyState = 3;
    this.emit('close');
  }
  type(data: string): void {
    this.emit('message', Buffer.from(JSON.stringify({ type: 'input', data })));
  }
  output(): string {
    return this.received.filter((message) => message.type === 'output').map((message) => (message as { data: string }).data).join('');
  }
}

const asSocket = (socket: FakeSocket) => socket as unknown as WebSocket;

async function until(check: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const managers: TerminalManager[] = [];
afterEach(() => {
  for (const manager of managers.splice(0)) manager.dispose();
});

describe('detectShells', () => {
  it('finds at least one shell, each with a unique id', () => {
    const shells = detectShells();
    expect(shells.length).toBeGreaterThan(0);
    expect(new Set(shells.map((shell) => shell.id)).size).toBe(shells.length);
  });
});

describe('terminalSupported', () => {
  it('offers the terminal on Windows and macOS, not on Linux', () => {
    expect(terminalSupported('win32')).toBe(true);
    expect(terminalSupported('darwin')).toBe(true);
    expect(terminalSupported('linux')).toBe(false);
  });
});

describe('ensureSpawnHelperExecutable', () => {
  const helperMode = (file: string) => fs.statSync(file).mode & 0o777;
  const packageAt = (files: Record<string, number>) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-pty-helper-'));
    for (const [relative, mode] of Object.entries(files)) {
      const file = path.join(root, relative);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '');
      fs.chmodSync(file, mode);
    }
    return root;
  };

  it('gives the macOS spawn-helper the execute bit the node-pty tarball leaves out', () => {
    const root = packageAt({ 'prebuilds/darwin-arm64/spawn-helper': 0o644 });
    try {
      ensureSpawnHelperExecutable(path.join(root, 'lib', 'index.js'), 'darwin', 'arm64');
      if (process.platform !== 'win32') expect(helperMode(path.join(root, 'prebuilds/darwin-arm64/spawn-helper')) & 0o111).toBe(0o111);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('takes the helper from build/Release when a local build put it there', () => {
    const root = packageAt({ 'build/Release/spawn-helper': 0o644, 'prebuilds/darwin-x64/spawn-helper': 0o644 });
    try {
      ensureSpawnHelperExecutable(path.join(root, 'lib', 'index.js'), 'darwin', 'x64');
      if (process.platform !== 'win32') {
        expect(helperMode(path.join(root, 'build', 'Release', 'spawn-helper')) & 0o111).toBe(0o111);
        // The prebuild node-pty does not use stays as it was.
        expect(helperMode(path.join(root, 'prebuilds', 'darwin-x64', 'spawn-helper')) & 0o111).toBe(0);
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('chmods the helper to 755 exactly when it is not executable, and says why when it cannot', () => {
    const root = packageAt({ 'prebuilds/darwin-arm64/spawn-helper': 0o644 });
    const entry = path.join(root, 'lib', 'index.js');
    const helper = path.join(root, 'prebuilds', 'darwin-arm64', 'spawn-helper');
    try {
      // Same decision on every host: the test hands the function the answer a Mac would give.
      const needed: Array<[string, number]> = [];
      ensureSpawnHelperExecutable(entry, 'darwin', 'arm64', {
        access: () => { throw Object.assign(new Error('not executable'), { code: 'EACCES' }); },
        chmod: (file, mode) => { needed.push([file, mode]); },
      });
      expect(needed).toEqual([[helper, 0o755]]);
      const already: Array<[string, number]> = [];
      ensureSpawnHelperExecutable(entry, 'darwin', 'arm64', { access: () => undefined, chmod: (file, mode) => { already.push([file, mode]); } });
      expect(already).toEqual([]);
      expect(() => ensureSpawnHelperExecutable(entry, 'darwin', 'arm64', {
        access: () => { throw new Error('EACCES'); },
        chmod: () => { throw new Error('EROFS: read-only file system'); },
      })).toThrow(/read-only/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('does nothing on another platform, when the helper is already executable, or when there is none', () => {
    const root = packageAt({ 'prebuilds/darwin-arm64/spawn-helper': 0o644 });
    try {
      ensureSpawnHelperExecutable(path.join(root, 'lib', 'index.js'), 'win32', 'x64');
      ensureSpawnHelperExecutable(path.join(root, 'lib', 'index.js'), 'linux', 'x64');
      if (process.platform !== 'win32') expect(helperMode(path.join(root, 'prebuilds', 'darwin-arm64', 'spawn-helper')) & 0o111).toBe(0);
      expect(() => ensureSpawnHelperExecutable(path.join(root, 'lib', 'index.js'), 'darwin', 'x64')).not.toThrow();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('TerminalManager', () => {
  it('runs a shell in the folder, streams it to an attached page and replays it to a late one', async () => {
    const manager = new TerminalManager();
    managers.push(manager);
    const profiles = await manager.profiles();
    if (!profiles.available) return; // no prebuilt node-pty for this platform: the tab says so instead
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'howl-pty-'));
    const info = await manager.create('scope-1', cwd, { profile: process.platform === 'win32' ? 'cmd' : 'sh' });
    expect(info.pid).toBeTypeOf('number');
    expect(manager.list('scope-1').map((item) => item.id)).toEqual([info.id]);
    expect(manager.list('scope-2')).toEqual([]);

    const page = new FakeSocket();
    manager.attach(info.id, asSocket(page));
    page.type('echo howl-marker-42\r');
    await until(() => /howl-marker-42[\s\S]*howl-marker-42/.test(page.output()));

    const late = new FakeSocket();
    manager.attach(info.id, asSocket(late));
    expect(late.output()).toContain('howl-marker-42');

    expect(manager.rename(info.id, '  build  ').title).toBe('build');
    expect(() => manager.rename(info.id, ' ')).toThrow();

    page.type('exit\r');
    await until(() => page.received.some((message) => message.type === 'exit'));
    expect(manager.get(info.id)?.exitCode).toBe(0);

    const restarted = await manager.restart(info.id);
    expect(restarted.exitCode).toBeNull();
    expect(restarted.pid).toBeTypeOf('number');
    expect(page.received.some((message) => message.type === 'reset')).toBe(true);

    manager.close(info.id);
    expect(manager.get(info.id)).toBeNull();
    expect(page.closed).toBe(1000);
  }, 30_000);

  it('refuses a socket for a terminal that does not exist', () => {
    const manager = new TerminalManager();
    const socket = new FakeSocket();
    manager.attach('missing', asSocket(socket));
    expect(socket.closed).toBe(4404);
  });
});
