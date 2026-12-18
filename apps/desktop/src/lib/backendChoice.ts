import type { BackendId } from '@howlness/protocol';

/**
 * The backends an edition offers. The Copilot-only install has no PI packages, so it cannot choose or configure either
 * PI backend (OpenRouter or DeepSeek); the full edition offers both and the Copilot CLI.
 */
export function availableBackends(copilotOnly: boolean): BackendId[] {
  return copilotOnly ? ['copilot'] : ['openrouter', 'deepseek', 'copilot'];
}
