import type { BackendId, ContextSetting, ContextTier } from '@howlness/protocol';

/**
 * The context size a Settings choice asks for on `backend`: Copilot takes a tier, PI a token cap (null = the model's
 * maximum). A field the backend does not use, a missing one, or an unusable value (an old or hand-edited settings
 * file) is no choice, so the caller falls back to what it did before.
 */
export function contextOfSetting(
  setting: ContextSetting | null | undefined,
  backend: BackendId,
): { contextTier?: ContextTier; contextLimit?: number | null } {
  if (!setting) return {};
  if (backend === 'copilot') {
    return setting.contextTier === 'default' || setting.contextTier === 'long_context' ? { contextTier: setting.contextTier } : {};
  }
  const limit = setting.contextLimit;
  if (limit === null) return { contextLimit: null };
  return typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0 ? { contextLimit: limit } : {};
}
