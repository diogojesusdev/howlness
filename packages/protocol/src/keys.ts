/**
 * What an OpenRouter or DeepSeek API key can look like.
 *
 * OpenRouter only reads `Bearer sk-or-…` as a key and DeepSeek takes `sk-…`: anything else reaches either as a
 * "missing authentication header", and the usual way that happens is a key from another service (a GitHub token
 * pasted into the field, or left in a config file). One check per provider lives here so the desktop key field, the
 * Electron shell's launch and the engine all refuse the same value with the same sentence: a key that cannot be one
 * is never stored, never read and never sent.
 */

/** A value that is some other service's token. */
export interface ForeignKey {
  /** What it is instead: "a GitHub token", "an Anthropic key". */
  what: string;
  /** The part that identifies it, so the user knows which key it is: `ghp_`, `sk-ant-`. Never more of it. */
  prefix: string;
}

export type ApiKeyShape =
  | { ok: true; key: string }
  | { ok: false; reason: string; foreign: ForeignKey | null };

/** The name the OpenRouter check has always used; both providers return the same shape. */
export type OpenRouterKeyShape = ApiKeyShape;
export type DeepSeekKeyShape = ApiKeyShape;

const FOREIGN_KEYS: Array<{ prefix: string; what: string }> = [
  { prefix: 'ghp_', what: 'a GitHub token' },
  { prefix: 'gho_', what: 'a GitHub token' },
  { prefix: 'ghu_', what: 'a GitHub token' },
  { prefix: 'ghs_', what: 'a GitHub token' },
  { prefix: 'github_pat_', what: 'a GitHub token' },
  { prefix: 'sk-ant-', what: 'an Anthropic key' },
  { prefix: 'sk-proj-', what: 'an OpenAI key' },
];

/** A key that is another provider's, including OpenRouter's (whose `sk-or-` also starts with DeepSeek's `sk-`). */
const DEEPSEEK_FOREIGN_KEYS: Array<{ prefix: string; what: string }> = [
  { prefix: 'sk-or-', what: 'an OpenRouter key' },
  ...FOREIGN_KEYS,
];

/**
 * The sentence for a key that cannot be used: what the value looks like (when that is recognisable) and where to
 * replace it. Never contains the key itself, so it can be logged, shown in a chip and put in a session's error.
 */
export function openRouterKeyProblemText(foreign: ForeignKey | null): string {
  const tail = foreign
    ? `That looks like ${foreign.what}, not an OpenRouter key.`
    : 'That does not look like an OpenRouter key.';
  return `${tail} OpenRouter keys start with "sk-or-". Replace it in Settings → Setup → Agentic Backend.`;
}

/** Checks the shape of an OpenRouter key; never echoes the key itself. */
export function checkOpenRouterKey(raw: unknown): OpenRouterKeyShape {
  if (typeof raw !== 'string') return { ok: false, reason: 'The key must be text.', foreign: null };
  const key = raw.trim();
  if (!key) return { ok: false, reason: 'The key is empty.', foreign: null };
  if (key.startsWith('sk-or-')) return { ok: true, key };
  const match = FOREIGN_KEYS.find((entry) => key.startsWith(entry.prefix));
  const foreign = match ? { what: match.what, prefix: match.prefix } : null;
  return { ok: false, reason: openRouterKeyProblemText(foreign), foreign };
}

/** The sentence for a DeepSeek key that cannot be used; never contains the key itself. */
export function deepSeekKeyProblemText(foreign: ForeignKey | null): string {
  const tail = foreign
    ? `That looks like ${foreign.what}, not a DeepSeek key.`
    : 'That does not look like a DeepSeek key.';
  return `${tail} DeepSeek keys start with "sk-". Replace it in Settings → Setup → Agentic Backend.`;
}

/**
 * Checks the shape of a DeepSeek key; never echoes the key itself. DeepSeek keys are long `sk-…` strings, and the
 * providers that also use that prefix (OpenRouter, Anthropic, OpenAI) are named instead of being passed to DeepSeek.
 */
export function checkDeepSeekKey(raw: unknown): DeepSeekKeyShape {
  if (typeof raw !== 'string') return { ok: false, reason: 'The key must be text.', foreign: null };
  const key = raw.trim();
  if (!key) return { ok: false, reason: 'The key is empty.', foreign: null };
  const match = DEEPSEEK_FOREIGN_KEYS.find((entry) => key.startsWith(entry.prefix));
  if (match) {
    const foreign = { what: match.what, prefix: match.prefix };
    return { ok: false, reason: deepSeekKeyProblemText(foreign), foreign };
  }
  if (key.startsWith('sk-') && key.length >= 20 && !/\s/.test(key)) return { ok: true, key };
  return { ok: false, reason: deepSeekKeyProblemText(null), foreign: null };
}

/**
 * A key this process can see but cannot use, as the app shows it: one sentence naming the place to fix it, and what
 * the value looks like when that is recognisable.
 */
export interface ApiKeyProblem {
  text: string;
  foreign: ForeignKey | null;
}

export type OpenRouterKeyProblem = ApiKeyProblem;
export type DeepSeekKeyProblem = ApiKeyProblem;

/**
 * The variable the desktop shell describes a stored key it refuses to hand over in (`{ foreign }` as JSON, or `{}`
 * for text that is not a key at all). The key itself is never passed this way: the shell keeps the file so the user
 * can replace it, and the engine still has to say in Settings what is wrong with it.
 */
export const KEY_REFUSED_ENV = 'HOWLNESS_OPENROUTER_KEY_REFUSED';

/** The same description for a stored DeepSeek key the shell refuses to hand over. */
export const DEEPSEEK_KEY_REFUSED_ENV = 'HOWLNESS_DEEPSEEK_KEY_REFUSED';
