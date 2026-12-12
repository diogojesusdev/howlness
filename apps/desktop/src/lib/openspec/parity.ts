import type { AgentMemoryState, MemoryPriority, ShippedStageInfo } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';

/**
 * The agent memory of a scope (5.1) and the OpenSpec stages it can turn on
 * (5.4). The memory is core — every repo or folder has one — while the shipped
 * stages only exist inside an OpenSpec root.
 */

const scopeBase = (scopeId: string) => `/api/scopes/${encodeURIComponent(scopeId)}`;
const openspecBase = (scopeId: string) => `${scopeBase(scopeId)}/openspec`;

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

export const fetchShippedStages = (scopeId: string) => api.get<ShippedStageInfo[]>(`${openspecBase(scopeId)}/shipped-stages`);

export const setShippedStage = (scopeId: string, name: string, enabled: boolean) =>
  api.put<ShippedStageInfo[]>(`${openspecBase(scopeId)}/shipped-stages`, { name, enabled });

