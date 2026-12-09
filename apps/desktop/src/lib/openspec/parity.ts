import type { AgentMemoryState, MemoryPriority, ShippedStageInfo } from '@howlness/protocol';
import { api } from '../api';

/**
 * Phase 5 parity client: the folder's agent memory (5.1) and the shipped
 * stages it can turn on (5.4).
 */

const base = (scopeId: string) => `/api/scopes/${encodeURIComponent(scopeId)}/openspec`;

export const fetchMemory = (scopeId: string) => api.get<AgentMemoryState>(`${base(scopeId)}/memory`);

export const addMemory = (scopeId: string, text: string, priority: MemoryPriority) =>
  api.post<AgentMemoryState>(`${base(scopeId)}/memory`, { text, priority });

export const updateMemory = (scopeId: string, id: string, patch: { text?: string; priority?: MemoryPriority }) =>
  api.put<AgentMemoryState>(`${base(scopeId)}/memory/${encodeURIComponent(id)}`, patch);

export const deleteMemory = (scopeId: string, id: string) =>
  api.del<AgentMemoryState>(`${base(scopeId)}/memory/${encodeURIComponent(id)}`);

export const fetchShippedStages = (scopeId: string) => api.get<ShippedStageInfo[]>(`${base(scopeId)}/shipped-stages`);

export const setShippedStage = (scopeId: string, name: string, enabled: boolean) =>
  api.put<ShippedStageInfo[]>(`${base(scopeId)}/shipped-stages`, { name, enabled });

