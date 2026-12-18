import type { BackendId, ModelInfo, SessionSummary } from '@howlness/protocol';

/** What the session menu and the switch dialog call each backend. */
export const BACKEND_LABELS: Record<BackendId, string> = {
  openrouter: 'OpenRouter (PI)',
  deepseek: 'DeepSeek (PI)',
  copilot: 'GitHub Copilot CLI',
};

/** The backend "Switch this session to …" would move a session to. */
export type SwitchTarget = { id: BackendId; label: string };

/**
 * The backend a switch would move `session` to: the one the app itself runs new sessions on, and only when that is not
 * the one this session already runs on. A sub-agent (its parent moves it), a hook's run, a temporary session and a
 * review stay where they are; the workspace orchestrator and a change master — the leads — move like any work session.
 */
export function switchTargetOf(
  session: Pick<SessionSummary, 'kind' | 'parentId' | 'hookRun' | 'backend'>,
  appBackend: BackendId | null | undefined,
): SwitchTarget | null {
  if (session.kind === 'review' || session.kind === 'temporary' || session.parentId || session.hookRun) return null;
  const app = appBackend ?? 'openrouter';
  if ((session.backend ?? 'openrouter') === app) return null;
  return { id: app, label: BACKEND_LABELS[app] };
}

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

/**
 * The model the backend-switch dialog starts on: the one last used on the target backend when that backend still offers
 * it, else the first model it offers (its catalogue is already cut to the allowed ones). Empty when it offers nothing,
 * which the dialog says instead of submitting.
 */
export function defaultSwitchModel(catalog: ModelInfo[], lastUsed: string | null): string {
  const refs = catalog.map(modelRef);
  if (lastUsed && refs.includes(lastUsed)) return lastUsed;
  return refs[0] ?? '';
}
