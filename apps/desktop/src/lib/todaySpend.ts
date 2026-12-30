import type { BackendId, ReviewCost, SpendByBackend } from '@howlness/protocol';
import { fmtSpent, fmtUsd, fmtUsdCents, totalUsd } from './format';

export const BACKEND_LABELS: Record<BackendId, string> = {
  openrouter: 'OpenRouter',
  deepseek: 'DeepSeek',
  copilot: 'Copilot',
};

/** The shortest window the hourly rate averages over: the first hour of the day, so a minute after midnight is not absurd. */
export const MIN_RATE_HOURS = 1;

export interface TodaySpendView {
  /** `$14.62 today` */
  today: string;
  /** `$1.83/hour` */
  rate: string;
  /** The tooltip: the backend's spend so far, the time elapsed and the rate, with the exact figures. */
  title: string;
  /** What a screen reader reads instead of the visible label. */
  ariaLabel: string;
}

/** Milliseconds since the start of the local day of `at`. */
export function elapsedTodayMs(at: Date): number {
  const start = new Date(at.getFullYear(), at.getMonth(), at.getDate());
  return Math.max(0, at.getTime() - start.getTime());
}

/** Today's average dollars per hour: the spend over the hours elapsed so far, never fewer than one. */
export function hourlyRate(usd: number, elapsedMs: number): number {
  const hours = Math.max(elapsedMs / 3_600_000, MIN_RATE_HOURS);
  return usd / hours;
}

function elapsedLabel(ms: number): string {
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) return 'less than a minute';
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

/**
 * What the top bar shows under the app name for the active backend's spend today, or null when that backend has
 * spent nothing yet (the same rule as before: nothing to say, nothing shown).
 */
export function todaySpendView(
  backend: BackendId,
  byBackend: SpendByBackend | null | undefined,
  at: Date = new Date(),
): TodaySpendView | null {
  const spent: ReviewCost | undefined = byBackend?.[backend];
  const amount = fmtSpent(spent);
  if (!amount) return null;

  const total = totalUsd(spent?.usd, spent?.credits);
  const elapsedMs = elapsedTodayMs(at);
  const rate = hourlyRate(total, elapsedMs);
  const elapsed = elapsedLabel(elapsedMs);
  const window = elapsedMs >= MIN_RATE_HOURS * 3_600_000
    ? `over the ${elapsed} elapsed so far`
    : `over the first hour (${elapsed} elapsed)`;
  const label = BACKEND_LABELS[backend];
  // A rate to the cent, like a price; only below a cent does it need the finer format to stay nonzero.
  const rateText = rate >= 0.01 ? fmtUsdCents(rate) : fmtUsd(rate);
  const title = `Spent by every ${label} session since midnight: ${amount}, an average of ${rateText}/hour ${window}. On the first day, only spend after tracking starts is included.`;
  return {
    today: `${amount} today`,
    rate: `${rateText}/hour`,
    title,
    ariaLabel: title,
  };
}
