import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

/**
 * Whether a process command line is the desktop dev loop of exactly this checkout.
 *
 * Matching on "the command line contains the checkout path" is wrong: worktrees live under `<root>\.worktrees\`, so a
 * session running `npm run app` in a worktree looked like the primary checkout's app, and the desktop shortcut then
 * reported "already running" and opened nothing. The script path must be this checkout's own `scripts/dev-electron.mjs`.
 */
export function isDevLoopOf(root, commandLine) {
  if (!commandLine) return false;
  // The command lines are Windows ones (the desktop shortcut is Windows only), whatever platform runs the tests.
  const script = path.win32.join(root, 'scripts', 'dev-electron.mjs').toLowerCase();
  const normalized = commandLine.replaceAll('/', '\\').toLowerCase();
  const index = normalized.indexOf(script);
  if (index < 0) return false;
  // Not a longer path that merely starts with the same text (dev-electron.mjs.bak, ...).
  const next = normalized[index + script.length];
  return next === undefined || next === '"' || next === ' ';
}

/**
 * The address of the small control channel a running dev loop listens on, one per checkout.
 *
 * The shortcut must not start another Electron to reach the running app: a second Electron can take the data folder
 * over (and then load a page that does not exist) instead of asking the first one to show itself.
 */
export function devControlEndpoint(root) {
  const id = crypto.createHash('sha256').update(path.resolve(root).toLowerCase()).digest('hex').slice(0, 10);
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\howlness-dev-${id}`
    : path.join(os.tmpdir(), `howlness-dev-${id}.sock`);
}

/** Listens for "show" requests from the desktop shortcut; returns the endpoint and a way to stop listening. */
export function listenForShow(root, onShow) {
  const endpoint = devControlEndpoint(root);
  if (process.platform !== 'win32') {
    try { fs.rmSync(endpoint, { force: true }); } catch { /* a leftover socket is harmless */ }
  }
  const server = net.createServer((socket) => {
    let received = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      received += chunk;
      if (!received.includes('\n')) return;
      if (received.trim() === 'show') {
        try { onShow(); } catch { /* the window is not up yet; it shows itself when it is */ }
      }
      socket.end('ok\n');
      socket.destroy();
    });
    socket.on('error', () => {});
  });
  server.on('error', () => {});
  server.listen(endpoint);
  return {
    endpoint,
    ready: new Promise((resolve) => {
      server.once('listening', resolve);
      server.once('error', resolve);
    }),
    close() {
      return new Promise((resolve) => {
        server.close(() => {
          if (process.platform !== 'win32') {
            try { fs.rmSync(endpoint, { force: true }); } catch { /* ignore */ }
          }
          resolve();
        });
      });
    },
  };
}

/** Asks a running dev loop to show its window. Resolves false when nothing is listening at that endpoint. */
export function requestShow(root, { timeoutMs = 1500 } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    let reply = '';
    const socket = net.connect(devControlEndpoint(root));
    const finish = (shown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(shown);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    socket.setEncoding('utf8');
    socket.on('connect', () => socket.write('show\n'));
    socket.on('data', (chunk) => {
      reply += chunk;
      if (reply.includes('\n')) finish(reply.trim() === 'ok');
    });
    socket.on('error', () => finish(false));
    socket.on('close', () => finish(false));
  });
}
