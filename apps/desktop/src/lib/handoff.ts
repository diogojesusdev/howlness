import type { BackendId, ModelInfo, SessionSummary } from '@howlness/protocol';

/** A catalog entry as the engine names models: `provider/id` (Copilot models are `copilot/id`). */
export const modelRef = (info: ModelInfo): string => `${info.provider}/${info.id}`;

/**
 * The model the hand-off dialog starts on for a backend: the one last used there when the catalog still has it, else
 * the first that is not the session's own model (on its own backend that would change nothing), else empty.
 */
export function handoffDefaultModel(
  catalog: ModelInfo[],
  backend: BackendId,
  session: Pick<SessionSummary, 'backend' | 'model'>,
  lastUsed: string | null,
): string {
  const sameBackend = (session.backend ?? 'openrouter') === backend;
  const usable = catalog.map(modelRef).filter((ref) => !(sameBackend && ref === session.model));
  if (lastUsed && usable.includes(lastUsed)) return lastUsed;
  return usable[0] ?? '';
}
