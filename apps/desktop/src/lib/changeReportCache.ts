import type { ChangeReport } from '@howlness/protocol';

// Last report per change, kept outside the status card so it survives the card being unmounted
// (switching sessions) and can be shown at once while a fresh one loads.
const reports = new Map<string, ChangeReport>();

const keyOf = (scopeId: string, change: string) => `${scopeId}\u0000${change}`;

export const cachedChangeReport = (scopeId: string | null, change: string | null | undefined): ChangeReport | null =>
  scopeId && change ? reports.get(keyOf(scopeId, change)) ?? null : null;

export const rememberChangeReport = (scopeId: string, change: string, report: ChangeReport): void => {
  reports.set(keyOf(scopeId, change), report);
};
