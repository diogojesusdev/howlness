import type { BackendId, Settings } from '@howlness/protocol';
import { PI_BACKENDS, backendOfModel } from './backends.js';

/**
 * The allowed-model whitelist (`Settings.allowedModels`): which models each backend may use. An empty or absent list
 * means every model of that backend — nobody can lock themselves out, and Copilot stays open until it is narrowed.
 * A non-empty list is the whole catalogue its pickers offer, and the engine never starts or switches a session to a
 * model outside it (the expensive mistake this exists for: a session that quietly ran on a model nobody meant to use).
 */

/** `provider/id`, the reference every picker, setting and session record uses for a model. */
export const modelRef = (model: { provider: string; id: string }): string => `${model.provider}/${model.id}`;

/** The model references a backend allows: trimmed, without blanks and without duplicates. Empty means all of them. */
export function allowedModels(settings: Pick<Settings, 'allowedModels'> | null | undefined, backend: BackendId): string[] {
  const listed = settings?.allowedModels?.[backend];
  if (!Array.isArray(listed)) return [];
  const clean = listed
    .filter((ref): ref is string => typeof ref === 'string')
    .map((ref) => ref.trim())
    .filter(Boolean);
  return [...new Set(clean)];
}

/** Whether a backend may use this model. A reference nobody named is nothing to judge, so it passes. */
export function allowsModel(settings: Pick<Settings, 'allowedModels'> | null | undefined, backend: BackendId, reference: string | null | undefined): boolean {
  if (!reference) return true;
  const allowed = allowedModels(settings, backend);
  return allowed.length === 0 || allowed.includes(reference);
}

/** What a picker may offer: the backend's catalogue cut to its whitelist, all of it when the whitelist is empty. */
export function allowedCatalog<T extends { provider: string; id: string }>(
  settings: Pick<Settings, 'allowedModels'> | null | undefined,
  backend: BackendId,
  models: readonly T[],
): T[] {
  const allowed = allowedModels(settings, backend);
  if (!allowed.length) return [...models];
  return models.filter((model) => allowed.includes(modelRef(model)));
}

export interface PickedModel {
  /** The model to use, or null when the whitelist leaves nothing the backend offers. */
  ref: string | null;
  /** What was asked for when the whitelist refused it: the session runs on the first allowed model instead. */
  coercedFrom: string | null;
}

/**
 * The model a session starts or switches on. `catalog` is what the backend offers right now (its references), `wanted`
 * what the caller asked for — the session's own pick, the Settings default, the model last used on that backend, a
 * preset's or a stage's — and `fallback` the backend's own default. A wanted model the whitelist excludes is never
 * used: the first allowed model the catalogue lists takes its place, and `coercedFrom` says what was dropped.
 */
export function pickAllowedModel(input: {
  settings: Pick<Settings, 'allowedModels'> | null | undefined;
  backend: BackendId;
  catalog: readonly string[];
  wanted?: string | null;
  fallback?: string | null;
}): PickedModel {
  const { settings, backend, catalog } = input;
  let wanted = input.wanted ?? null;
  if (backend === 'copilot' && wanted === 'copilot/auto' && catalog.includes('copilot/fusion')) wanted = 'copilot/fusion';
  if (backend === 'copilot' && wanted === 'copilot/fusion' && catalog.includes('copilot/auto')) wanted = 'copilot/auto';
  /** An empty catalogue (not loaded yet) judges nothing: it accepts whatever the caller named. */
  const offered = (reference: string | null | undefined): reference is string =>
    !!reference && (catalog.length === 0 || catalog.includes(reference));
  const allowed = allowedModels(settings, backend);
  if (!allowed.length) {
    if (offered(wanted)) return { ref: wanted, coercedFrom: null };
    if (offered(input.fallback)) return { ref: input.fallback, coercedFrom: null };
    return { ref: catalog[0] ?? null, coercedFrom: null };
  }
  if (offered(wanted) && allowed.includes(wanted)) return { ref: wanted, coercedFrom: null };
  const first = allowed.find((reference) => offered(reference)) ?? null;
  return { ref: first, coercedFrom: wanted && first ? wanted : null };
}

/** The one line an engine path says when it had to ignore a pick, so the log never hides a model change. */
export function coercionNote(backend: BackendId, picked: PickedModel): string | null {
  if (!picked.coercedFrom) return null;
  return `model ${picked.coercedFrom} is not allowed on ${backend}, so ${picked.ref ?? 'no model'} is used instead (Settings > Models)`;
}

/**
 * Drops a stored choice the whitelist no longer allows, so a saved setting cannot keep starting sessions on a model
 * the user excluded: the Settings default and the model last used on each backend. Rewrites in place (the store's own
 * copy) and reports whether anything changed.
 */
export function dropDisallowedChoices(settings: Settings): boolean {
  let changed = false;
  const narrow = (backend: BackendId): string[] => allowedModels(settings, backend);
  if (settings.defaultModel) {
    const allowed = narrow(backendOfModel(settings.defaultModel));
    if (allowed.length && !allowed.includes(settings.defaultModel)) {
      settings.defaultModel = null;
      changed = true;
    }
  }
  for (const backend of [...PI_BACKENDS, 'copilot'] as const) {
    const allowed = narrow(backend);
    const last = settings.lastUsed?.[backend];
    if (allowed.length && last?.model && !allowed.includes(last.model)) {
      settings.lastUsed = { ...settings.lastUsed, [backend]: { ...last, model: null } };
      changed = true;
    }
    const pick = settings.defaults?.[backend];
    if (allowed.length && pick?.model && !allowed.includes(pick.model)) {
      settings.defaults = { ...settings.defaults, [backend]: { ...pick, model: null } };
      changed = true;
    }
  }
  return changed;
}
