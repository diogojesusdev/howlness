import type { CopilotQuota } from '@howlness/protocol';

export type QuotaTone = 'ok' | 'warn' | 'danger';

export interface QuotaMeter {
  /** Share left, rounded for the label and the bar. */
  percent: number;
  tone: QuotaTone;
  /** The exact figures, for the tooltip. */
  title: string;
}

/** At or below these shares left the meter turns warning / danger. */
export const QUOTA_WARN_AT = 25;
export const QUOTA_DANGER_AT = 10;

const grouped = (value: number): string => Math.round(value).toLocaleString('en-US');

/** `2027-01-01` or a full ISO stamp, as a date; null when it is not one. */
export function quotaResetDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const at = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(at.getTime())) return null;
  return at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/**
 * What the composer shows for the account's monthly Copilot quota, or null when nothing should show: no figure yet,
 * or an unlimited plan (there is nothing left to watch).
 */
export function quotaMeter(quota: CopilotQuota | null | undefined): QuotaMeter | null {
  if (!quota || quota.unlimited || quota.percentLeft === null || !Number.isFinite(quota.percentLeft)) return null;
  const left = Math.min(100, Math.max(0, quota.percentLeft));
  const percent = Math.round(left);
  const tone: QuotaTone = left <= QUOTA_DANGER_AT ? 'danger' : left <= QUOTA_WARN_AT ? 'warn' : 'ok';
  const lines = [`Copilot monthly quota: ${percent}% left`];
  if (quota.used !== null && quota.total !== null) lines.push(`${grouped(quota.used)} of ${grouped(quota.total)} used`);
  const reset = quotaResetDate(quota.resetsAt);
  if (reset) lines.push(`Resets ${reset}`);
  return { percent, tone, title: lines.join('. ') };
}
