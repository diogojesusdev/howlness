import { backendDefaults, type BackendId, type ContextTier, type Settings } from '@howlness/protocol';
import { preferredModel } from './format';

type Catalog = ReadonlyArray<{ provider: string; id: string }>;

const ref = (model: { provider: string; id: string }) => `${model.provider}/${model.id}`;

/** True when `value` names a model the catalog lists. An empty catalog (not loaded yet) accepts anything. */
function available(catalog: Catalog, value: string | null | undefined): value is string {
  if (!value) return false;
  return catalog.length === 0 || catalog.some((model) => ref(model) === value);
}

/**
 * The model a picker starts on, first match wins:
 * 1. what the user picked in this dialog or composer (`explicit`),
 * 2. the model of the session being continued (`session`),
 * 3. the Settings choice, if the user set one ("always start on"),
 * 4. the model last used on this backend,
 * 5. the built-in preference (Copilot Fusion or Sonnet 5.5), then the first model listed.
 * A candidate missing from the catalog is skipped, so a retired model never leaves a picker empty or broken.
 */
export function resolveModel(input: {
  explicit?: string | null;
  session?: string | null;
  settings?: Partial<Pick<Settings, 'defaultModel' | 'defaults' | 'lastUsed'>> | null;
  backend: BackendId;
  catalog: Catalog;
}): string | null {
  const { catalog, backend, settings } = input;
  const candidates = [
    input.explicit,
    input.session,
    // The Settings choice of this backend; a legacy global one only when its model belongs to this backend.
    backendDefaults(settings, backend).model,
    settings?.lastUsed?.[backend]?.model,
  ];
  for (const candidate of candidates) {
    if (backend === 'copilot' && catalog.length && candidate === 'copilot/auto' && available(catalog, 'copilot/fusion')) return 'copilot/fusion';
    if (backend === 'copilot' && catalog.length && candidate === 'copilot/fusion' && available(catalog, 'copilot/auto')) return 'copilot/auto';
    if (available(catalog, candidate)) return candidate;
  }
  return preferredModel(catalog) ?? (catalog[0] ? ref(catalog[0]) : null);
}

/** The effort a picker starts on: explicit, the session's, the last used on this backend, then the Settings value. */
export function resolveThinking(input: {
  explicit?: string | null;
  session?: string | null;
  settings?: Partial<Pick<Settings, 'defaultThinking' | 'defaults' | 'lastUsed'>> | null;
  backend: BackendId;
}): string {
  return input.explicit || input.session || input.settings?.lastUsed?.[input.backend]?.thinking || backendDefaults(input.settings, input.backend).thinking || 'high';
}

/** What a context picker shows: a PI token cap, or the Copilot tier. One of them is null, per backend. */
export interface ContextChoice {
  contextLimit: number | null;
  contextTier: ContextTier | null;
}

/**
 * The context size a picker starts on: a continuing session keeps its own, else the size last used on this backend
 * (PI: the token cap, Copilot: the tier), else the model's maximum / the default tier. A remembered token cap is
 * dropped when the model's window is smaller, because the engine would refuse it.
 */
export function resolveContext(input: {
  session?: ContextChoice | null;
  settings?: Partial<Pick<Settings, 'lastUsed' | 'defaultContext' | 'defaults'>> | null;
  backend: BackendId;
  /** The window of the model the picker shows, when it is known. */
  contextWindow?: number | null;
}): ContextChoice {
  if (input.session) return { contextLimit: input.session.contextLimit ?? null, contextTier: input.session.contextTier ?? null };
  const last = input.settings?.lastUsed?.[input.backend];
  // The Settings choice for new sessions beats what was last used (this backend's entry, or its legacy matching one).
  const chosen = backendDefaults(input.settings, input.backend).context ?? undefined;
  if (input.backend === 'copilot') return { contextLimit: null, contextTier: chosen?.contextTier ?? last?.contextTier ?? null };
  const limit = chosen?.contextLimit !== undefined ? chosen.contextLimit : last?.contextLimit ?? null;
  const window = input.contextWindow;
  const fits = typeof limit === 'number' && limit > 0 && (typeof window !== 'number' || window <= 0 || limit <= window);
  return { contextLimit: fits ? limit : null, contextTier: null };
}
