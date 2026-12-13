import type { CliToolInstallState } from '@howlness/protocol';
import { api } from './api';

/**
 * Installs a CLI tool through the engine (winget or Homebrew) and follows the job until it ends, reporting each
 * state so the caller can show the log. Resolves with the last state, whether it worked or not.
 */
export async function installCliTool(id: string, onState: (state: CliToolInstallState) => void = () => {}): Promise<CliToolInstallState> {
  let state = await api.post<CliToolInstallState>(`/api/cli-tools/${id}/install`);
  onState(state);
  while (state.state === 'running') {
    await new Promise((resolve) => setTimeout(resolve, 900));
    state = await api.get<CliToolInstallState>(`/api/cli-tools/${id}/install`);
    onState(state);
  }
  return state;
}
