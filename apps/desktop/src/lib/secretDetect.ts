/**
 * Finds the likely secret in text the user is about to send, so the app can
 * offer to keep it out of the chat (see SecretWarning). Only well-known shapes
 * and "NAME=value" assignments are matched, to avoid crying wolf.
 */

const KNOWN: Array<{ re: RegExp; name: string }> = [
  { re: /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b/, name: 'GITHUB_TOKEN' },
  { re: /\b(AKIA[0-9A-Z]{16})\b/, name: 'AWS_ACCESS_KEY_ID' },
  { re: /\b(xox[abprs]-[A-Za-z0-9-]{10,})\b/, name: 'SLACK_TOKEN' },
  { re: /\b(sk-[A-Za-z0-9_-]{20,})\b/, name: 'API_KEY' },
  { re: /\b(eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})\b/, name: 'JWT_TOKEN' },
  { re: /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})/i, name: 'BEARER_TOKEN' },
  { re: /(-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----)/, name: 'PRIVATE_KEY' },
];

const ASSIGNED = /\b([A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY))\s*[=:]\s*["']?([^\s"'`]{8,})/i;

/** What stands for a value, not a value: variables, placeholders, masks. */
const PLACEHOLDER = /^(\$|%|<|\{|\*|\.{3}|x{4,}|your[-_]|change[-_]?me|example)/i;

export interface FoundSecret {
  /** The text that must not reach the model. */
  value: string;
  /** A name it can be stored under, derived from the key or the label. */
  name: string;
}

/** A name the engine will accept, derived from whatever the user typed. */
export function nameFrom(raw: unknown): string {
  const name = String(raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return /^[A-Z]/.test(name) ? name.slice(0, 64) : `SECRET_${name}`.slice(0, 64);
}

/** { value, name } for the first likely secret in the text, or null. */
export function findSecret(text: string): FoundSecret | null {
  const source = String(text ?? '');
  const assigned = ASSIGNED.exec(source);
  if (assigned && !PLACEHOLDER.test(assigned[2]!)) return { value: assigned[2]!, name: nameFrom(assigned[1]) };
  for (const { re, name } of KNOWN) {
    const found = re.exec(source);
    if (found) return { value: found[1]!, name };
  }
  return null;
}
