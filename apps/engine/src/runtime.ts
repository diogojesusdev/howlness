/**
 * Under the desktop shell the engine runs on Electron's own Node: the shell starts
 * the Electron binary with ELECTRON_RUN_AS_NODE=1. That variable only has to reach
 * this process. It is dropped here so that nothing the engine starts on the user's
 * behalf inherits it (shells, MCP servers, project commands): a project that launches
 * Electron itself would otherwise silently get a plain Node. Import this module first.
 */
export const underElectron = typeof process.versions.electron === 'string';

if (underElectron) delete process.env.ELECTRON_RUN_AS_NODE;

/** Environment for a child process: when it is this very binary it needs the flag to behave as Node. */
export function withNodeMode(command: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return underElectron && command === process.execPath ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env;
}
