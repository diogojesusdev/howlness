import fs from 'node:fs';
import path from 'node:path';
import { run } from './proc.mjs';

/** Where npm's own CLI sits next to a node binary (Windows installer layout, then the Unix one). */
export function findNpmCli(nodePath) {
  const dir = path.dirname(nodePath);
  return [
    path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ].find((file) => fs.existsSync(file)) ?? null;
}

const quote = (arg) => (/[\s"]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg);

/**
 * Runs npm as `node npm-cli.js ...`, so no shell is involved. Only when npm's CLI cannot be found does it fall back to
 * the `npm` command, which on Windows is a .cmd shim and needs one (arguments are quoted, none come from the network).
 */
export function runNpm(ctx, args, options = {}) {
  const env = { ...ctx.env };
  if (ctx.registry) env.npm_config_registry = ctx.registry;
  const cli = findNpmCli(ctx.node);
  if (cli) return run(ctx.node, [cli, ...args], { ...options, env });
  if (process.platform === 'win32') return run('npm.cmd', args.map(quote), { ...options, env, shell: true });
  return run('npm', args, { ...options, env });
}
