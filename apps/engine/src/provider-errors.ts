/**
 * When a provider request fails, PI ends the turn with an assistant message whose `stopReason` is
 * `error` and whose `errorMessage` holds the provider's reply. These helpers turn that into the
 * text a person should read.
 */

interface AssistantLike {
  stopReason?: unknown;
  errorMessage?: unknown;
}

/** The provider's error text when the assistant message is a failed turn, else null. */
export function providerFailure(message: AssistantLike): string | null {
  const text = typeof message.errorMessage === 'string' ? message.errorMessage.trim() : '';
  if (message.stopReason === 'error' || text) return text || 'The model request failed.';
  return null;
}

const AUTH_FAILURE = /\b401\b|authentication_error|missing authentication header|no auth credentials|invalid api key/i;

/** First word of a key up to its first separator: `ghp_`, `sk-ant-`. Never more than that. */
function keyKind(key: string): string {
  const match = /^[A-Za-z0-9]+[_-](?:[A-Za-z]+-)?/.exec(key);
  return match ? match[0] : `${key.slice(0, 3)}…`;
}

/**
 * Explains what an OpenRouter authentication failure means. Only what can be recognised is
 * rewritten: anything else is passed through unchanged.
 */
export function friendlyProviderError(raw: string, key: string | null): string {
  if (!AUTH_FAILURE.test(raw)) return raw;
  if (key && !key.startsWith('sk-or-')) {
    return `OpenRouter refused the request (401): the API key in use starts with "${keyKind(key)}", which is not an OpenRouter key. `
      + 'OpenRouter keys start with "sk-or-". Replace it in Settings → OpenRouter.';
  }
  if (!key) {
    return `OpenRouter refused the request (401): no API key is set. Add one in Settings → OpenRouter. (${raw})`;
  }
  return `OpenRouter rejected the API key (401). Check or replace it in Settings → OpenRouter. (${raw})`;
}
