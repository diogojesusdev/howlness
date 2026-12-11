import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Runs npm without a shell: as `node <npm-cli.js>` when npm's CLI sits next to the running node (the Windows layout),
 * otherwise as the `npm` command (a .cmd shim on Windows, so that one case needs a shell).
 */
export function npmInvocation(args) {
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  const cli = candidates.find((file) => fs.existsSync(file));
  if (cli) return { command: process.execPath, args: [cli, ...args], shell: false };
  return { command: 'npm', args, shell: process.platform === 'win32' };
}

export function runNpm(args, options = {}) {
  const invocation = npmInvocation(args);
  return execFileSync(invocation.command, invocation.args, { stdio: 'inherit', shell: invocation.shell, ...options });
}
