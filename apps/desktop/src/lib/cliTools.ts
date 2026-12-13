import type { CliToolInstallState } from '@howlness/protocol';
import { api } from './api';

/**
 * Which identities a CLI tool lets sessions use, as the card's tick list keeps it: kept in the tool's own order, so a
 * row never jumps while the user clicks through them, and an id the tool no longer has is dropped on the way.
 */
export function toggleAccount(allowed: readonly string[], id: string, identities: readonly string[]): string[] {
  const next = allowed.includes(id) ? allowed.filter((name) => name !== id) : [...allowed, id];
  return identities.filter((name) => next.includes(name));
}

/** Every identity of the tool, for the "All" control. */
export function everyAccount(identities: readonly string[]): string[] {
  return [...identities];
}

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
