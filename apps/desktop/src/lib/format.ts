export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = Date.now();
  const diff = now - date.getTime();
  if (diff < 60_000) return 'now';
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h`;
  if (diff < 7 * 86_400_000) return `${Math.round(diff / 86_400_000)}d`;
  return date.toLocaleDateString();
}

/** Clock time. With `seconds`, for moments that can happen more than once a minute. */
export function fmtClock(iso: string | null | undefined, seconds = false): string {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}) });
}

export function fmtUsd(value: number): string {
  if (!Number.isFinite(value)) return '$0.00';
  if (value === 0) return '$0.00';
  if (value < 0.01) return `$${value.toFixed(4)}`;
  if (value < 1) return `$${value.toFixed(3)}`;
  return `$${value.toFixed(2)}`;
}

/**
 * Dollars to the cent, for a total the user compares (one workspace against another). Below a cent the exact
 * figure says nothing, so it rounds up to "<$0.01" instead of pretending to be zero.
 */
export function fmtUsdCents(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '$0.00';
  if (value < 0.01) return '<$0.01';
  return `$${value.toFixed(2)}`;
}

/** GitHub Copilot AI credits: a running total the CLI reports, not an estimate. */
export function fmtCredits(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '— credits';
  const rounded = value < 1 ? Math.round(value * 1000) / 1000 : Math.round(value * 100) / 100;
  return `${rounded} credit${rounded === 1 ? '' : 's'}`;
}

/**
 * What a change spent, short enough for a rail row or a header chip: Copilot credits when any session ran on Copilot
 * ("649 cr", "12.4 cr"), else dollars. Empty when nothing was spent.
 */
export function fmtSpent(spent: { usd: number; credits?: number } | null | undefined): string {
  if (!spent) return '';
  const credits = spent.credits ?? 0;
  if (credits > 0) return `${credits >= 100 ? Math.round(credits) : Math.round(credits * 10) / 10} cr`;
  return spent.usd > 0 ? fmtUsdCents(spent.usd) : '';
}

/** The same in full, for a tooltip: both currencies when there are both. */
export function spentTitle(spent: { usd: number; credits?: number } | null | undefined): string {
  if (!spent) return '';
  const parts = [(spent.credits ?? 0) > 0 ? fmtCredits(spent.credits) : '', spent.usd > 0 ? fmtUsdCents(spent.usd) : ''].filter(Boolean);
  return `Spent by every session of this change, archived and deleted ones included: ${parts.join(' · ')}`;
}

export function fmtTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value < 1000) return String(Math.round(value));
  if (value < 1_000_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}k`;
  return `${(value / 1_000_000).toFixed(1)}M`;
}

/** Context window size: whole k below 1M ("131k", "164k"), M with at most one decimal ("1M", "1.5M"). */
export function fmtContext(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value < 1000) return String(Math.round(value));
  const thousands = Math.round(value / 1000);
  if (thousands < 1000) return `${thousands}k`;
  return `${String(Math.round(value / 100_000) / 10)}M`;
}

/**
 * Caps offered under "Model maximum": the fixed ladder, minus anything that is not a smaller window.
 * A tier equal to the maximum, or one `fmtContext` renders like the maximum (1_000_000 on a 1M window),
 * would be a second row for the same ceiling, so it is dropped instead of listed.
 */
export function contextTiers(contextWindow: number | null | undefined): number[] {
  if (!contextWindow || !Number.isFinite(contextWindow) || contextWindow <= 0) return [];
  const maxLabel = fmtContext(contextWindow);
  return [32_000, 64_000, 128_000, 200_000, 256_000, 512_000, 1_000_000]
    .filter((size) => size < contextWindow && fmtContext(size) !== maxLabel)
    .sort((a, b) => a - b);
}

export function fmtDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const totalSeconds = Math.round(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function basename(filePath: string): string {
  return filePath.split(/[\\/]/).pop() ?? filePath;
}

export function shortModel(id: string | null | undefined): string {
  if (!id) return 'no model';
  const tail = id.split('/').pop() ?? id;
  return tail.replace(/^claude-/, 'claude ').replace(/-\d{8}$/, '');
}

/** Prefer Fusion on Copilot and keep the Sonnet fallback for other catalogs. */
export function preferredModel(models: ReadonlyArray<{ provider: string; id: string }>): string | null {
  if (models.some((model) => model.provider === 'copilot' && model.id === 'fusion')) return 'copilot/fusion';
  const found = models.find((model) => /sonnet-5[.-]5(?!\d)/i.test(model.id));
  return found ? `${found.provider}/${found.id}` : null;
}

export function modelFamily(id: string | null | undefined): string {
  if (!id) return '';
  const lower = id.toLowerCase();
  if (lower.includes('claude')) return 'Claude';
  if (lower.includes('gpt')) return 'GPT';
  if (lower.includes('gemini')) return 'Gemini';
  if (lower.includes('deepseek')) return 'DeepSeek';
  if (lower.includes('llama')) return 'Llama';
  if (lower.includes('qwen')) return 'Qwen';
  if (lower.includes('mistral')) return 'Mistral';
  return 'Other';
}
