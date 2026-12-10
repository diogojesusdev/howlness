/**
 * What an OpenRouter API key can look like. OpenRouter only reads `Bearer sk-or-…` as a key, so
 * anything else reaches it as a "missing authentication header". Refusing it when it is saved is
 * cheaper than a silent dead turn later.
 */

const FOREIGN_KEYS: Array<{ prefix: string; what: string }> = [
  { prefix: 'ghp_', what: 'a GitHub token' },
  { prefix: 'gho_', what: 'a GitHub token' },
  { prefix: 'ghu_', what: 'a GitHub token' },
  { prefix: 'ghs_', what: 'a GitHub token' },
  { prefix: 'github_pat_', what: 'a GitHub token' },
  { prefix: 'sk-ant-', what: 'an Anthropic key' },
  { prefix: 'sk-proj-', what: 'an OpenAI key' },
];

export type KeyShape = { ok: true; key: string } | { ok: false; reason: string };

/** Checks the shape of a pasted OpenRouter key; never echoes the key itself. */
export function checkOpenRouterKey(raw: unknown): KeyShape {
  if (typeof raw !== 'string') return { ok: false, reason: 'The key must be text.' };
  const key = raw.trim();
  if (!key) return { ok: false, reason: 'The key is empty.' };
  if (key.startsWith('sk-or-')) return { ok: true, key };
  const foreign = FOREIGN_KEYS.find((entry) => key.startsWith(entry.prefix));
  const tail = foreign
    ? `That looks like ${foreign.what}, not an OpenRouter key.`
    : 'That does not look like an OpenRouter key.';
  return { ok: false, reason: `${tail} OpenRouter keys start with "sk-or-".` };
}
