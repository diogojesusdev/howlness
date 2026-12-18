import type { AgentMemoryState, Scope } from '@howlness/protocol';
import { HttpError, type ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import type { OpenSpecDetector } from './detect.js';
import type { ScopeMemory } from '../../memory.js';

/**
 * Phase 5 routes under `/api/scopes/:id/openspec`, kept apart from routes.ts:
 * the folder's agent memory (5.1, an alias of the core `/api/scopes/:id/memory`
 * routes kept for older clients). Like every OpenSpec route they 404 when the
 * scope is not an OpenSpec root.
 */
export interface ParityRouteDeps {
  scopes: ScopeStore;
  detector: OpenSpecDetector;
  memory: ScopeMemory;
  /** Something the panel shows changed (the memory, the stage list). */
  notify: (scopeId: string, change: string | null) => void;
}

const BASE = '/api/scopes/:id/openspec';
const objectBody = (body: unknown): Record<string, unknown> => (body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {});

export function registerParityRoutes(server: ApiServer, deps: ParityRouteDeps): void {
  const scopeOf = (id: string): Scope => {
    const scope = deps.scopes.get(id);
    if (!scope) throw new HttpError(404, 'scope not found');
    if (!(scope.openspec?.root ?? deps.detector.rootOf(scope))) throw new HttpError(404, 'This folder is not an OpenSpec root (no openspec/ folder).');
    return scope;
  };
  const memoryOf = (id: string) => deps.memory.store(scopeOf(id).id);
  const changed = (id: string): AgentMemoryState => {
    deps.notify(id, null);
    return deps.memory.store(id).state();
  };

  server
    .get(`${BASE}/memory`, ({ params }): AgentMemoryState => memoryOf(params.id!).state())
    .post(`${BASE}/memory`, ({ params, body }): AgentMemoryState => {
      const raw = objectBody(body);
      memoryOf(params.id!).add({ text: raw.text, priority: raw.priority, by: 'user' });
      return changed(params.id!);
    })
    .put(`${BASE}/memory/:memoryId`, ({ params, body }): AgentMemoryState => {
      const raw = objectBody(body);
      memoryOf(params.id!).update(params.memoryId!, { text: raw.text, priority: raw.priority, by: 'user' });
      return changed(params.id!);
    })
    // The user can delete any note, whatever its priority.
    .delete(`${BASE}/memory/:memoryId`, ({ params }): AgentMemoryState => {
      memoryOf(params.id!).remove(params.memoryId!, { force: true });
      return changed(params.id!);
    });
}
