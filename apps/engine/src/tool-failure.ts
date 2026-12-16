/** What a failed tool card says when the backend gave no reason at all. */
export const TOOL_FAILED_EMPTY = 'The tool failed without returning a message';

const FIELDS = ['message', 'error', 'detailedContent', 'stderr', 'reason'] as const;

/**
 * The reason a backend gave for a failed call outside the result text: an `error` string or object
 * (`{ message, code }`), or a message field on the update or its raw output. Empty when there is none.
 */
export function failureReason(...sources: unknown[]): string {
  for (const source of sources) {
    const text = reasonOf(source, 0);
    if (text) return text;
  }
  return '';
}

function reasonOf(value: unknown, depth: number): string {
  if (typeof value === 'string') return value.trim() ? value : '';
  if (!value || typeof value !== 'object' || depth > 2 || Array.isArray(value)) return '';
  const record = value as Record<string, unknown>;
  for (const field of FIELDS) {
    const text = reasonOf(record[field], depth + 1);
    if (text) return text;
  }
  return '';
}

/** A failed call always says something: its text, else the reason found beside it, else the plain "no message" note. */
export function failedResultText(text: string | undefined, ...sources: unknown[]): string {
  return text?.trim() ? text : failureReason(...sources) || TOOL_FAILED_EMPTY;
}
