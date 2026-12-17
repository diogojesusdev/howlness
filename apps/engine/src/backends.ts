import type { BackendId } from '@howlness/protocol';

/**
 * The two backends that run in-process on PI. OpenRouter and DeepSeek share the agent loop and the model runtime; the
 * backend id is also the PI provider id each one asks for, and names the key it uses (`OPENROUTER_API_KEY`,
 * `DEEPSEEK_API_KEY`).
 */
export const PI_BACKENDS = ['openrouter', 'deepseek'] as const;
export type PiBackend = (typeof PI_BACKENDS)[number];

/** OpenRouter and DeepSeek share the in-process PI loop; the Copilot CLI is the other runtime. */
export function isPiBackend(backend: BackendId): backend is PiBackend {
  return backend === 'openrouter' || backend === 'deepseek';
}

/** The backend a `provider/id` model reference belongs to. The mock provider stands in for PI in fake mode. */
export function backendOfModel(reference: string | null | undefined): BackendId {
  if (reference?.startsWith('copilot/')) return 'copilot';
  if (reference?.startsWith('deepseek/')) return 'deepseek';
  return 'openrouter';
}

/** The full name a note in a conversation uses for a backend. */
export const BACKEND_LABELS: Record<BackendId, string> = {
  openrouter: 'OpenRouter (PI)',
  deepseek: 'DeepSeek (PI)',
  copilot: 'GitHub Copilot CLI',
};

/** The short name a sentence about a key, a model or an allowlist uses. */
export const BACKEND_NAMES: Record<BackendId, string> = {
  openrouter: 'OpenRouter',
  deepseek: 'DeepSeek',
  copilot: 'Copilot',
};

/**
 * The PI models that belong to one backend. Fake mode's `mock` provider stands in for every PI backend; the test
 * stubs of older code also use `mock` for the OpenRouter loop without setting `fake`, so it stays accepted there.
 */
export function piModelsFor<T extends { provider: string }>(models: readonly T[], backend: PiBackend, fake = false): T[] {
  if (fake) return [...models];
  return backend === 'openrouter'
    ? models.filter((model) => model.provider === 'openrouter' || model.provider === 'mock')
    : models.filter((model) => model.provider === 'deepseek');
}
