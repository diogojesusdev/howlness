/**
 * What an OpenRouter API key can look like. The check itself is shared with the engine and the Electron shell
 * (`@howlness/protocol`), so a value refused here is refused everywhere it could be read: saved, launched or sent.
 */

export { KEY_REFUSED_ENV, checkOpenRouterKey, openRouterKeyProblemText } from '@howlness/protocol';
export type { ForeignKey, OpenRouterKeyProblem, OpenRouterKeyShape as KeyShape } from '@howlness/protocol';
