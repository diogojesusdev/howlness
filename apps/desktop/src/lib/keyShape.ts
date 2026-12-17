/**
 * What an OpenRouter or DeepSeek API key can look like. The check itself is shared with the engine and the Electron
 * shell (`@howlness/protocol`), so a value refused here is refused everywhere it could be read: saved, launched or sent.
 */

export {
  DEEPSEEK_KEY_REFUSED_ENV,
  KEY_REFUSED_ENV,
  checkDeepSeekKey,
  checkOpenRouterKey,
  deepSeekKeyProblemText,
  openRouterKeyProblemText,
} from '@howlness/protocol';
export type { DeepSeekKeyProblem, DeepSeekKeyShape, ForeignKey, OpenRouterKeyProblem, OpenRouterKeyShape as KeyShape } from '@howlness/protocol';
