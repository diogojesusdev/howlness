import type { SecretInfo, SecretsState } from '@howlness/protocol';
import { api } from './api';

/**
 * The stored secret names, shared by the 🔑 button and the paste warning so the
 * count never goes stale. The values live only in the engine: this holds names.
 */
export const secretsState = $state<{
  loaded: boolean;
  list: SecretInfo[];
  max: number;
  store: string;
}>({ loaded: false, list: [], max: 0, store: '' });

function apply(state: SecretsState): SecretsState {
  secretsState.list = state.secrets;
  secretsState.max = state.max;
  secretsState.store = state.store;
  secretsState.loaded = true;
  return state;
}

export async function refreshSecrets(): Promise<void> {
  apply(await api.get<SecretsState>('/api/secrets'));
}

export async function saveSecret(name: string, value: string): Promise<SecretsState> {
  return apply(await api.post<SecretsState>('/api/secrets', { name, value }));
}

export async function deleteSecret(name: string): Promise<SecretsState> {
  return apply(await api.del<SecretsState>(`/api/secrets/${encodeURIComponent(name)}`));
}
