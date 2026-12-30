import type { BackendId, CopilotQuota } from '@howlness/protocol';

export type QuotaTone = 'ok' | 'warn' | 'danger';

export interface QuotaMeter {
  /** Share used, rounded for the label and the bar. */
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
 * What the top bar shows beside Copilot for the account's monthly quota, as the share already used, or null when
 * nothing should show: no figure yet, or an unlimited plan (there is nothing to watch).
 */
export function quotaMeter(quota: CopilotQuota | null | undefined): QuotaMeter | null {
  if (!quota || quota.unlimited || quota.percentLeft === null || !Number.isFinite(quota.percentLeft)) return null;
  const left = Math.min(100, Math.max(0, quota.percentLeft));
  // 100% means nothing is left: a sliver still left reads 99%.
  const percent = Math.min(Math.round(100 - left), left > 0 ? 99 : 100);
  const tone: QuotaTone = left <= QUOTA_DANGER_AT ? 'danger' : left <= QUOTA_WARN_AT ? 'warn' : 'ok';
  const used = quota.used !== null && quota.total !== null ? ` (${grouped(quota.used)} of ${grouped(quota.total)})` : '';
  const lines = [`Copilot plan this month: ${percent}% used${used}`];
  const reset = quotaResetDate(quota.resetsAt);
  if (reset) lines.push(`Resets ${reset}`);
  return { percent, tone, title: lines.join('. ') };
}

/**
 * The Copilot quota the top bar shows: only while Copilot is the active backend, since the figure belongs to
 * Copilot and would otherwise read as the active backend's own usage.
 */
export function activeQuotaMeter(backend: BackendId, quota: CopilotQuota | null | undefined): QuotaMeter | null {
  return backend === 'copilot' ? quotaMeter(quota) : null;
}
