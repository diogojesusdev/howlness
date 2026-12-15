import type { BackendId } from '@howlness/protocol';

type HookModel = { backend: BackendId; ref: string };

export async function selectHookModel(
  model: string | null | undefined,
  backend: BackendId,
  pick: (backend: BackendId) => Promise<HookModel | null>,
): Promise<HookModel | null> {
  const ref = model?.trim() || 'auto';
  if (ref !== 'auto') {
    const modelBackend = ref.startsWith('copilot/') ? 'copilot' : 'openrouter';
    if (backend === 'copilot' && modelBackend !== 'copilot') {
      throw new Error('This hook uses a non-Copilot model. Choose a Copilot model or auto for Copilot sessions.');
    }
    return { backend: modelBackend, ref };
  }
  if (backend === 'copilot') return pick('copilot').catch(() => null);

  const order: BackendId[] = ['openrouter', 'copilot'];
  for (const candidate of order) {
    const found = await pick(candidate).catch(() => null);
    if (found) return found;
  }
  return null;
}
