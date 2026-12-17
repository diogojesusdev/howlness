/**
 * What an OpenRouter API key can look like.
 *
 * OpenRouter only reads `Bearer sk-or-…` as a key: anything else reaches it as a "missing authentication header",
 * and the usual way that happens is a key from another service (a GitHub token pasted into the field, or left in a
 * config file). One check lives here so the desktop key field, the Electron shell's launch and the engine all refuse
 * the same value with the same sentence: a key that cannot be one is never stored, never read and never sent.
 */

/** A value that is some other service's token. */
export interface ForeignKey {
  /** What it is instead: "a GitHub token", "an Anthropic key". */
  what: string;
  /** The part that identifies it, so the user knows which key it is: `ghp_`, `sk-ant-`. Never more of it. */
  prefix: string;
}

export type OpenRouterKeyShape =
  | { ok: true; key: string }
  | { ok: false; reason: string; foreign: ForeignKey | null };

const FOREIGN_KEYS: Array<{ prefix: string; what: string }> = [
  { prefix: 'ghp_', what: 'a GitHub token' },
  { prefix: 'gho_', what: 'a GitHub token' },
  { prefix: 'ghu_', what: 'a GitHub token' },
  { prefix: 'ghs_', what: 'a GitHub token' },
  { prefix: 'github_pat_', what: 'a GitHub token' },
  { prefix: 'sk-ant-', what: 'an Anthropic key' },
  { prefix: 'sk-proj-', what: 'an OpenAI key' },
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

/**
 * A key this process can see but cannot use, as the app shows it: one sentence naming the place to fix it, and what
 * the value looks like when that is recognisable.
 */
export interface OpenRouterKeyProblem {
  text: string;
  foreign: ForeignKey | null;
}

/**
 * The variable the desktop shell describes a stored key it refuses to hand over in (`{ foreign }` as JSON, or `{}`
 * for text that is not a key at all). The key itself is never passed this way: the shell keeps the file so the user
 * can replace it, and the engine still has to say in Settings what is wrong with it.
 */
export const KEY_REFUSED_ENV = 'HOWLNESS_OPENROUTER_KEY_REFUSED';
