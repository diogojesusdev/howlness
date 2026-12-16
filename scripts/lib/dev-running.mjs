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
  const script = path.join(root, 'scripts', 'dev-electron.mjs').toLowerCase();
  const normalized = commandLine.replaceAll('/', '\\').toLowerCase();
  const index = normalized.indexOf(script);
  if (index < 0) return false;
  // Not a longer path that merely starts with the same text (dev-electron.mjs.bak, ...).
  const next = normalized[index + script.length];
  return next === undefined || next === '"' || next === ' ';
}
