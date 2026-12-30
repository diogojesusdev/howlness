import type {
  BackendAutoApprover,
  BackendDefaults,
  BackendId,
  BackendRunbookGenerator,
  BackendSessionTracker,
  ContextSetting,
  ContextTier,
  OpenSpecScopeSettings,
  OpenSpecSettings,
  OpenSpecStageChoice,
  OpenSpecStageDefaults,
  OpenSpecStageSettings,
  OpenSpecStageTier,
  Settings,
} from './index.js';

/** Every backend the engine knows, in the order the UI lists them. */
export const BACKEND_IDS: readonly BackendId[] = ['openrouter', 'deepseek', 'copilot'];

/** Whether a stored value names a backend this app knows. */
export function isBackendId(value: unknown): value is BackendId {
  return value === 'openrouter' || value === 'deepseek' || value === 'copilot';
}

/** The backend a `provider/id` model reference belongs to (the same rule the engine's `backendOfModel` uses). */
export function modelBackend(reference: string | null | undefined): BackendId {
  if (reference?.startsWith('copilot/')) return 'copilot';
  if (reference?.startsWith('deepseek/')) return 'deepseek';
  return 'openrouter';
}

const own = (value: object | null | undefined, key: string): boolean => !!value && Object.prototype.hasOwnProperty.call(value, key);

/** Whether a model reference belongs to `backend`. The fake-mode `mock` provider stands in for either PI backend. */
export function modelBelongsTo(reference: string | null | undefined, backend: BackendId): boolean {
  if (!reference) return false;
  if (reference.startsWith('mock/')) return backend === 'openrouter' || backend === 'deepseek';
  return modelBackend(reference) === backend;
}

/** A model reference only when it is non-empty and belongs to `backend`. */
function modelFor(reference: unknown, backend: BackendId): string | null {
  if (typeof reference !== 'string') return null;
  const value = reference.trim();
  return value && modelBelongsTo(value, backend) ? value : null;
}

/** The valid context fields of a choice, or null when it carries none. */
function contextOf(source: { contextTier?: unknown; contextLimit?: unknown } | null | undefined): ContextSetting | null {
  if (!source) return null;
  const out: ContextSetting = {};
  if (source.contextTier === 'default' || source.contextTier === 'long_context') out.contextTier = source.contextTier as ContextTier;
  if (source.contextLimit === null) out.contextLimit = null;
  else if (typeof source.contextLimit === 'number' && Number.isSafeInteger(source.contextLimit) && source.contextLimit > 0) out.contextLimit = source.contextLimit;
  return Object.keys(out).length ? out : null;
}

export interface ResolvedBackendDefaults {
  /** The model new sessions start on, only when it belongs to that backend. */
  model: string | null;
  /** The effort new sessions start on, or null when none was saved. */
  thinking: string | null;
  /** The context size new sessions start on, or null when none was saved. */
  context: ContextSetting | null;
}

type DefaultsSource = Partial<Pick<Settings, 'defaultModel' | 'defaultThinking' | 'defaultContext' | 'defaults'>>;

/**
 * The new-session picks for one backend. A backend's own entry wins; when it has none, the old global pick is used
 * only for the backend its model belongs to (a global pick naming another backend's model is ignored, and so are the
 * effort and context that were saved with it). A stored model of another backend is dropped rather than returned.
 */
export function backendDefaults(settings: DefaultsSource | null | undefined, backend: BackendId): ResolvedBackendDefaults {
  const stored = settings?.defaults?.[backend];
  if (stored) {
    return {
      model: stored.model == null ? null : modelFor(stored.model, backend),
      thinking: typeof stored.thinking === 'string' && stored.thinking.trim() ? stored.thinking.trim() : null,
      context: stored.context ? contextOf(stored.context) : null,
    };
  }
  const legacyModel = modelFor(settings?.defaultModel, backend);
  const legacyMatches = !settings?.defaultModel || !!legacyModel;
  return {
    model: legacyModel,
    thinking: legacyMatches && typeof settings?.defaultThinking === 'string' && settings.defaultThinking.trim() ? settings.defaultThinking.trim() : null,
    context: legacyMatches && settings?.defaultContext ? contextOf(settings.defaultContext) : null,
  };
}

/** Saves a backend's new-session picks, keeping every other backend's entry. Seeds from the fallback on first write. */
export function updateBackendDefaults(
  settings: DefaultsSource | null | undefined,
  backend: BackendId,
  patch: BackendDefaults,
): Partial<Record<BackendId, BackendDefaults>> {
  const existing = settings?.defaults?.[backend];
  const base: BackendDefaults = existing
    ? { ...existing }
    : (() => {
      const resolved = backendDefaults(settings, backend);
      return { model: resolved.model, thinking: resolved.thinking, context: resolved.context ?? {} };
    })();
  return { ...(settings?.defaults ?? {}), [backend]: { ...base, ...patch } };
}

type RunbookSource = Partial<Pick<Settings, 'runbookGenerator' | 'runbookGenerators'>>;

export interface ResolvedRunbookGenerator {
  /** The generator's own model pick, only when it belongs to that backend. */
  model: string | null;
  /** The generator's own effort pick. */
  thinking: string | null;
  /** The generator's own context pick. */
  context: ContextSetting | null;
}

/**
 * The runbook generator picks saved for one backend. A backend without its own entry falls back to the old global
 * value only when its model belongs to that backend; an explicit pick naming another backend's model is ignored.
 */
export function backendRunbookGenerator(settings: RunbookSource | null | undefined, backend: BackendId): ResolvedRunbookGenerator {
  const stored = settings?.runbookGenerators?.[backend];
  if (stored) {
    return {
      model: stored.model == null ? null : modelFor(stored.model, backend),
      thinking: typeof stored.thinking === 'string' && stored.thinking.trim() ? stored.thinking.trim() : null,
      context: stored.context ? contextOf(stored.context) : null,
    };
  }
  const legacy = settings?.runbookGenerator;
  if (!legacy) return { model: null, thinking: null, context: null };
  const legacyModel = legacy.model == null ? null : modelFor(legacy.model, backend);
  const matches = !legacy.model || !!legacyModel;
  return {
    model: legacyModel,
    thinking: matches && typeof legacy.thinking === 'string' && legacy.thinking.trim() ? legacy.thinking.trim() : null,
    context: matches ? contextOf(legacy) : null,
  };
}

/** Saves a backend's runbook generator picks, keeping every other backend's entry. Seeds from the fallback on first write. */
export function updateBackendRunbookGenerator(
  settings: RunbookSource | null | undefined,
  backend: BackendId,
  patch: Partial<BackendRunbookGenerator>,
): Partial<Record<BackendId, BackendRunbookGenerator>> {
  const existing = settings?.runbookGenerators?.[backend];
  const base: BackendRunbookGenerator = existing
    ? { ...existing }
    : (() => {
      const resolved = backendRunbookGenerator(settings, backend);
      return { model: resolved.model, thinking: resolved.thinking, context: resolved.context ?? {} };
    })();
  return { ...(settings?.runbookGenerators ?? {}), [backend]: { ...base, ...patch } };
}

/** The auto-approval classifier's default effort (ADR-0057): one short verdict needs little thinking. */
export const AUTO_APPROVER_EFFORT = 'low';

export interface ResolvedAutoApprover {
  /** A model reference of that backend, or null for `auto` (the backend's fastest good model). */
  model: string | null;
  thinking: string;
}

/** The auto-approval classifier picks for one backend; a model of another backend, or `auto`, reads as null. */
export function backendAutoApprover(settings: Partial<Pick<Settings, 'autoApprovers'>> | null | undefined, backend: BackendId): ResolvedAutoApprover {
  const stored = settings?.autoApprovers?.[backend];
  const model = stored?.model && stored.model !== 'auto' ? modelFor(stored.model, backend) : null;
  const thinking = typeof stored?.thinking === 'string' && stored.thinking.trim() ? stored.thinking.trim() : AUTO_APPROVER_EFFORT;
  return { model, thinking };
}

/** Saves a backend's classifier picks, keeping every other backend's entry. */
export function updateBackendAutoApprover(
  settings: Partial<Pick<Settings, 'autoApprovers'>> | null | undefined,
  backend: BackendId,
  patch: Partial<BackendAutoApprover>,
): Partial<Record<BackendId, BackendAutoApprover>> {
  return { ...(settings?.autoApprovers ?? {}), [backend]: { ...(settings?.autoApprovers?.[backend] ?? {}), ...patch } };
}

/** The Sessions Tracker's default effort: short labels need little thinking. */
export const SESSION_TRACKER_EFFORT = 'low';

export interface ResolvedSessionTracker {
  /** A model reference of that backend, or null for `auto` (the backend's fastest good model). */
  model: string | null;
  thinking: string;
  /** On unless switched off in Settings. */
  enabled: boolean;
}

/** The Sessions Tracker picks for one backend; a model of another backend, or `auto`, reads as null. */
export function backendSessionTracker(settings: Partial<Pick<Settings, 'sessionTracker'>> | null | undefined, backend: BackendId): ResolvedSessionTracker {
  const stored = settings?.sessionTracker?.[backend];
  const model = stored?.model && stored.model !== 'auto' ? modelFor(stored.model, backend) : null;
  const thinking = typeof stored?.thinking === 'string' && stored.thinking.trim() ? stored.thinking.trim() : SESSION_TRACKER_EFFORT;
  return { model, thinking, enabled: stored?.enabled !== false };
}

/** Saves a backend's Sessions Tracker picks, keeping every other backend's entry. */
export function updateBackendSessionTracker(
  settings: Partial<Pick<Settings, 'sessionTracker'>> | null | undefined,
  backend: BackendId,
  patch: Partial<BackendSessionTracker>,
): Partial<Record<BackendId, BackendSessionTracker>> {
  return { ...(settings?.sessionTracker ?? {}), [backend]: { ...(settings?.sessionTracker?.[backend] ?? {}), ...patch } };
}

/** One stage choice, only when its model (if any) belongs to `backend`. */
function choiceFor(choice: OpenSpecStageChoice | null | undefined, backend: BackendId): OpenSpecStageChoice | undefined {
  if (!choice) return undefined;
  if (typeof choice.model === 'string' && choice.model.trim() && !modelBelongsTo(choice.model, backend)) return undefined;
  return choice;
}

function filterStageSettings(map: OpenSpecStageSettings | null | undefined, backend: BackendId): OpenSpecStageSettings {
  const out: OpenSpecStageSettings = {};
  if (!map) return out;
  for (const [stage, choice] of Object.entries(map)) {
    const kept = choiceFor(choice, backend);
    if (kept) out[stage] = kept;
  }
  return out;
}

type GlobalSettingsSource = Partial<Pick<Settings, 'openspec'>>;

/**
 * The global OpenSpec stage choices for one backend: its stored map when it has one, else the old global map cut to
 * the choices whose model belongs to that backend (choices without a model apply to every backend).
 */
export function stageSettingsFor(settings: GlobalSettingsSource | null | undefined, backend: BackendId): OpenSpecStageSettings {
  const stored = settings?.openspec?.stageSettingsByBackend?.[backend];
  if (stored !== undefined) return filterStageSettings(stored, backend);
  return filterStageSettings(settings?.openspec?.stageSettings, backend);
}

/** The workspace's own stage choices for one backend, falling back to its legacy map the same way. */
export function scopeStageSettingsFor(
  scope: Pick<OpenSpecScopeSettings, 'stageSettings' | 'stageSettingsByBackend'> | null | undefined,
  backend: BackendId,
): OpenSpecStageSettings {
  const stored = scope?.stageSettingsByBackend?.[backend];
  if (stored !== undefined) return filterStageSettings(stored, backend);
  return filterStageSettings(scope?.stageSettings, backend);
}

/** Saves a backend's global stage choices, keeping every other backend's entry and the rest of the OpenSpec settings. */
export function setGlobalStageSettings(
  settings: GlobalSettingsSource | null | undefined,
  backend: BackendId,
  next: OpenSpecStageSettings,
): OpenSpecSettings {
  const current = settings?.openspec ?? {};
  return {
    ...current,
    stageSettingsByBackend: { ...(current.stageSettingsByBackend ?? {}), [backend]: next },
  };
}

/** Saves a backend's workspace stage choices, keeping every other backend's entry and the legacy fields untouched. */
export function setScopeStageSettings(
  scope: OpenSpecScopeSettings,
  backend: BackendId,
  next: OpenSpecStageSettings,
): OpenSpecScopeSettings {
  const { stageSettingsByBackend = {}, ...rest } = scope;
  return { ...rest, stageSettingsByBackend: { ...stageSettingsByBackend, [backend]: next } };
}

/**
 * The tier defaults for one backend: its stored map when it has one, else the old global tiers whose model belongs to
 * that backend (a tier without a model applies to every backend).
 */
export function stageDefaultsFor(settings: GlobalSettingsSource | null | undefined, backend: BackendId): Partial<OpenSpecStageDefaults> {
  const stored = settings?.openspec?.stageDefaultsByBackend?.[backend];
  if (stored !== undefined) {
    const out: Partial<OpenSpecStageDefaults> = {};
    for (const key of ['strong', 'normal'] as const) {
      const tier = stored[key];
      if (tier && (!tier.model || modelBelongsTo(tier.model, backend))) out[key] = tier as OpenSpecStageTier;
    }
    return out;
  }
  const legacy = settings?.openspec?.stageDefaults;
  if (!legacy) return {};
  const out: Partial<OpenSpecStageDefaults> = {};
  for (const key of ['strong', 'normal'] as const) {
    const tier = legacy[key];
    if (tier && (!tier.model || modelBelongsTo(tier.model, backend))) out[key] = tier as OpenSpecStageTier;
  }
  return out;
}

/** Whether a settings object has a stored per-backend entry for the given backend (used to tell "no entry" from "empty"). */
export function hasBackendDefaults(settings: DefaultsSource | null | undefined, backend: BackendId): boolean {
  return !!settings?.defaults && own(settings.defaults, backend);
}

/** ACP accepts Fusion tiers at launch. Carry an ordinary reasoning choice across model switches. */
export type FusionTier = 'standard' | 'high' | 'max';
export function fusionTier(level?: string | null): FusionTier {
  if (level === 'max') return 'max';
  return level && ['off', 'none', 'minimal', 'low', 'medium', 'standard'].includes(level) ? 'standard' : 'high';
}

export function modelThinking(reference: string | null | undefined, level: string): string {
  if (reference === 'copilot/fusion') return fusionTier(level);
  return level === 'standard' ? 'medium' : level;
}
