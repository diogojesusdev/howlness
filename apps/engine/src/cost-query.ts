import type { BackendId, CostReview } from '@howlness/protocol';
import { HttpError } from './server.js';

/** Reads the period and backend a cost request asks for. */

const isBackend = (value: unknown): value is BackendId => value === 'copilot' || value === 'deepseek' || value === 'openrouter';

function period(from: unknown, to: unknown): { from: number; to: number } {
  const start = Number(from);
  const end = Number(to);
  if (from == null || to == null || !Number.isFinite(start) || !Number.isFinite(end) || start >= end) throw new HttpError(400, 'from and to must be times, from before to');
  return { from: start, to: end };
}

export function costPeriod(url: URL, active: BackendId): { backend: BackendId; from: number; to: number } {
  const backend = url.searchParams.get('backend');
  return { backend: isBackend(backend) ? backend : active, ...period(url.searchParams.get('from'), url.searchParams.get('to')) };
}

/** A review of a workspace is always of the workspace the session is started in. */
export function readCostReview(input: Partial<CostReview>, scopeId: string, active: BackendId): CostReview {
  const level = input.level === 'app' ? 'app' : 'workspace';
  return { level, backend: isBackend(input.backend) ? input.backend : active, scopeId: level === 'app' ? null : scopeId, ...period(input.from, input.to) };
}
