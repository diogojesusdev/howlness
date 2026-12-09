import type { AgentMemoryState, Scope, ShippedStageInfo } from '@howlness/protocol';
import { HttpError, type ApiServer } from '../../server.js';
import type { ScopeStore } from '../../scopes.js';
import type { OpenSpecDetector } from './detect.js';
import type { ScopeMemory } from '../../memory.js';
import type { OpenSpecState } from './state.js';

/**
 * Phase 5 routes under `/api/scopes/:id/openspec`, kept apart from routes.ts:
 * the folder's agent memory (5.1, an alias of the core `/api/scopes/:id/memory`
 * routes kept for older clients) and the shipped stages it can turn on (5.4).
 * Like every OpenSpec route they 404 when the scope is not an OpenSpec root.
 */
export interface ParityRouteDeps {
  scopes: ScopeStore;
  detector: OpenSpecDetector;
  state: OpenSpecState;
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
    })
    .get(`${BASE}/shipped-stages`, ({ params }): ShippedStageInfo[] => deps.state.shipped(scopeOf(params.id!).id))
    .put(`${BASE}/shipped-stages`, ({ params, body }): ShippedStageInfo[] => {
      const scope = scopeOf(params.id!);
      const raw = objectBody(body);
      deps.state.setShipped(scope.id, raw.name, raw.enabled);
      // The stage buttons and the Checks strip change.
      deps.notify(scope.id, null);
      return deps.state.shipped(scope.id);
    });
}
