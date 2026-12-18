import type { AgentMemoryState, MemoryPriority } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';

/**
 * The agent memory of a scope (5.1). The memory is core — every repo or folder
 * has one.
 */

const scopeBase = (scopeId: string) => `/api/scopes/${encodeURIComponent(scopeId)}`;
export const fetchMemory = (scopeId: string) => api.get<AgentMemoryState>(`${scopeBase(scopeId)}/memory`);

export const addMemory = (scopeId: string, text: string, priority: MemoryPriority) =>
  api.post<AgentMemoryState>(`${scopeBase(scopeId)}/memory`, { text, priority });

export const updateMemory = (scopeId: string, id: string, patch: { text?: string; priority?: MemoryPriority }) =>
  api.put<AgentMemoryState>(`${scopeBase(scopeId)}/memory/${encodeURIComponent(id)}`, patch);

export const clearMemory = (scopeId: string) => api.del<AgentMemoryState>(`${scopeBase(scopeId)}/memory`);

export const deleteMemory = (scopeId: string, id: string) =>
  api.del<AgentMemoryState>(`${scopeBase(scopeId)}/memory/${encodeURIComponent(id)}`);

/** `reload` runs once per burst of memory writes, whoever made them (this window or a session). */
export function onMemoryChanged(scopeId: string, reload: () => void, delayMs = 200): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = store.onEvent((event) => {
    if (event.type !== 'memory.changed' || event.scopeId !== scopeId) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      reload();
    }, delayMs);
  });
  return () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
  };
}

