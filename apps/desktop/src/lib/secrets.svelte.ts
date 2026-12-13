import type { SecretInfo, SecretsState } from '@howlness/protocol';
import { api } from './api';
import { store } from './store.svelte';

/** A stored name, and whether it is an older secret every workspace shares (saved before secrets were per workspace). */
export type ScopedSecret = SecretInfo & { shared?: boolean };

/**
 * The stored secret names of the current workspace, shared by the 🔑 button and the paste warning so the count never
 * goes stale. The values live only in the engine: this holds names, and a value is fetched only when the user asks to
 * see or edit it.
 */
export const secretsState = $state<{
  loaded: boolean;
  scopeId: string | null;
  list: ScopedSecret[];
  max: number;
  store: string;
}>({ loaded: false, scopeId: null, list: [], max: 0, store: '' });

const scopeQuery = (scopeId: string | null) => (scopeId ? `?scope=${encodeURIComponent(scopeId)}` : '');

function apply(state: SecretsState, scopeId: string | null): SecretsState {
  secretsState.scopeId = scopeId;
  secretsState.list = state.secrets;
  secretsState.max = state.max;
  secretsState.store = state.store;
  secretsState.loaded = true;
  return state;
}

/** The workspace the composer works in: the open session's, or the draft's. */
export const currentSecretScope = (): string | null => store.activeSession?.scopeId ?? store.scopeId ?? null;

export async function refreshSecrets(scopeId: string | null = currentSecretScope()): Promise<void> {
  apply(await api.get<SecretsState>(`/api/secrets${scopeQuery(scopeId)}`), scopeId);
}

export async function saveSecret(name: string, value: string, scopeId: string | null = currentSecretScope()): Promise<SecretsState> {
  return apply(await api.post<SecretsState>('/api/secrets', { name, value, scope: scopeId }), scopeId);
}

export async function deleteSecret(name: string, scopeId: string | null = currentSecretScope()): Promise<SecretsState> {
  return apply(await api.del<SecretsState>(`/api/secrets/${encodeURIComponent(name)}${scopeQuery(scopeId)}`), scopeId);
}

/** One value, for the user's eyes only: shown or put in the edit fields, never sent to a session. */
export async function secretValue(name: string, scopeId: string | null = currentSecretScope()): Promise<string> {
  return (await api.get<{ value: string | null }>(`/api/secrets/${encodeURIComponent(name)}/value${scopeQuery(scopeId)}`)).value ?? '';
}
