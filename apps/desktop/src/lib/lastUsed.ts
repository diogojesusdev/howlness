import type { BackendId, Settings } from '@howlness/protocol';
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
 * 5. the built-in preference (Sonnet 5.5), then the first model listed.
 * A candidate missing from the catalog is skipped, so a retired model never leaves a picker empty or broken.
 */
export function resolveModel(input: {
  explicit?: string | null;
  session?: string | null;
  settings?: Pick<Settings, 'defaultModel' | 'lastUsed'> | null;
  backend: BackendId;
  catalog: Catalog;
}): string | null {
  const { catalog, backend, settings } = input;
  const candidates = [
    input.explicit,
    input.session,
    // The Settings choice is an OpenRouter ref; Copilot has its own list.
    backend === 'copilot' ? null : settings?.defaultModel,
    settings?.lastUsed?.[backend]?.model,
  ];
  for (const candidate of candidates) if (available(catalog, candidate)) return candidate;
  return preferredModel(catalog) ?? (catalog[0] ? ref(catalog[0]) : null);
}

/** The effort a picker starts on: explicit, the session's, the last used on this backend, then the Settings value. */
export function resolveThinking(input: {
  explicit?: string | null;
  session?: string | null;
  settings?: Pick<Settings, 'defaultThinking' | 'lastUsed'> | null;
  backend: BackendId;
}): string {
  return input.explicit || input.session || input.settings?.lastUsed?.[input.backend]?.thinking || input.settings?.defaultThinking || 'high';
}
