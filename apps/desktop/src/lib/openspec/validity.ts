import type { ValidationReport } from '@howlness/protocol';

/** The badge a change carries for `openspec validate`: one word when its files are fine, the number of problems when not. */
export interface Validity {
  ok: boolean;
  text: string;
  tip: string;
}

/** Null when there is nothing to say: never checked, or the OpenSpec CLI is missing (the validate view says how to get it). */
export function validityOf(report: Pick<ValidationReport, 'ok' | 'error' | 'items'> | null): Validity | null {
  if (!report || report.error) return null;
  if (report.ok) return { ok: true, text: 'Valid', tip: 'The change\'s files follow the OpenSpec rules (openspec validate). Opens the report' };
  const issues = report.items.filter((item) => !item.valid).flatMap((item) => item.issues);
  const count = Math.max(1, issues.filter((issue) => issue.level === 'ERROR').length || issues.length);
  return { ok: false, text: `${count} spec problem${count === 1 ? '' : 's'}`, tip: `${issues[0]?.message ?? 'openspec validate found problems'}. Opens the report` };
}
