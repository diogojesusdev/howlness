import type { RunShell } from '../background.js';

/** Runs a background command in the shell the agent's `bash` tool uses, with the same environment and process-tree kill. */
export const runBackgroundShell: RunShell = async (command, cwd, options) => {
  const { createLocalBashOperations } = await import('@earendil-works/pi-coding-agent');
  return createLocalBashOperations().exec(command, cwd, options);
};
