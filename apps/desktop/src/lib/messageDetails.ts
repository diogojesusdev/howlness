import type { ApprovalMode, RequestSettings, RequestUsage, TimelineItem } from '@howlness/protocol';
import { fmtContext, fmtCredits, fmtDuration, fmtTokens, fmtUsd, shortModel } from './format';

/** One line of a reply's "what this ran with and cost" panel. */
export interface DetailRow {
  label: string;
  value: string;
}

/** A reply whose settings and usage the panel describes. */
export type ReplyItem = Extract<TimelineItem, { kind: 'assistant' }>;

/** What a field says when the engine or the backend never reported it. */
export const NOT_REPORTED = 'not reported';

/** The words the pickers use for the tool-approval mode, so the panel says the same thing. */
export const APPROVAL_LABELS: Record<ApprovalMode, string> = {
  all: 'Allow all',
  safe: 'Allow reads',
  ask: 'Always ask',
};

/** PI's token cap, or the Copilot tier, in the words the context picker uses. */
export function contextText(settings: Pick<RequestSettings, 'contextLimit' | 'contextTier'>): string {
  if (settings.contextTier) return settings.contextTier === 'long_context' ? 'long context' : 'default';
  if (!settings.contextLimit) return 'model maximum';
  return `${fmtContext(settings.contextLimit)} tokens`;
}

/** What was asked for, followed by what the backend served when that differs (`auto → claude opus-5.5`). */
function askedThenServed(asked: string, served: string[] | undefined): string {
  if (!served?.length) return asked || NOT_REPORTED;
  const got = served.join(', ');
  if (!asked || asked === got) return got;
  return `${asked} → ${got}`;
}

/**
 * The settings a reply ran with, one row each. `settings` is absent on items written before the engine recorded
 * them: the panel then says so once instead of drawing seven rows of "not reported". `served` is what the backend
 * really used (Copilot `auto` chooses it), shown next to what was asked for.
 */
function settingsRows(settings: RequestSettings | undefined, model: string | undefined, served: RequestUsage['served']): DetailRow[] {
  if (!settings) return [{ label: 'settings', value: 'not recorded for this reply' }];
  const skills = settings.skills ?? [];
  const context = contextText(settings);
  const askedModel = settings.model ?? model;
  return [
    { label: 'model', value: askedModel || served ? askedThenServed(askedModel ? shortModel(askedModel) : '', served?.models.map(shortModel)) : shortModel(askedModel) },
    { label: 'effort', value: askedThenServed(settings.thinking ?? '', served?.efforts) },
    { label: 'context', value: served?.contextWindow ? `${context} (${fmtContext(served.contextWindow)} tokens)` : context },
    { label: 'mode', value: settings.mode || NOT_REPORTED },
    { label: 'skills', value: skills.length ? skills.join(', ') : 'automatic' },
    { label: 'permissions', value: settings.approvals ? APPROVAL_LABELS[settings.approvals] : 'from Settings' },
    { label: 'agent', value: settings.presetName || NOT_REPORTED },
  ];
}

/**
 * What one request cost, as its backend reported it: dollars on OpenRouter, AI credits on Copilot, and the tokens
 * when the backend reports them per call (the Copilot CLI reports its tokens once per turn, so a reply has none).
 */
function usageRows(usage: RequestUsage | undefined): DetailRow[] {
  const cost = usage?.costUsd != null && usage.costUsd > 0
    ? fmtUsd(usage.costUsd)
    : usage?.credits != null && usage.credits > 0
      ? fmtCredits(usage.credits)
      : NOT_REPORTED;
  const tokens = usage && (usage.tokensIn != null || usage.tokensOut != null)
    ? `${fmtTokens(usage.tokensIn ?? 0)} in · ${fmtTokens(usage.tokensOut ?? 0)} out`
    : NOT_REPORTED;
  return [
    { label: 'cost', value: cost },
    { label: 'tokens', value: tokens },
  ];
}

/** Every row of the panel, in reading order: what the request ran with, what it cost, and how long it took. */
export function detailRows(item: ReplyItem): DetailRow[] {
  const took = typeof item.durationMs === 'number' && Number.isFinite(item.durationMs) && item.durationMs >= 0
    ? fmtDuration(item.durationMs)
    : NOT_REPORTED;
  return [
    ...settingsRows(item.settings, item.model, item.usage?.served),
    ...usageRows(item.usage),
    { label: 'took', value: took },
  ];
}
