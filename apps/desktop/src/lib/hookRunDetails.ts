import type { HookOutcomeKind } from '@howlness/protocol';
import type { IconName } from './icons';

const decisions = new Set(['allow', 'deny', 'ask', 'modify-args', 'rewrite-prompt', 'redo', 'rewrite-reply', 'edit-result', 'none']);

function isDecision(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const decision = (value as Record<string, unknown>).decision;
  return typeof decision === 'string' && decisions.has(decision);
}

function parseJson(text: string): unknown {
  try { return JSON.parse(text) as unknown; } catch { return undefined; }
}

/** Hide the hook protocol decision, not unrelated JSON the model chose to show. */
export function hookResponse(answer: string): string {
  const withoutFences = answer.replace(/```(?:json)?[ \t]*\r?\n([\s\S]*?)```/gi, (whole, content: string) => {
    const parsed = parseJson(content);
    if (isDecision(parsed)) return '';
    return parsed === undefined ? whole : `\`\`\`json\n${JSON.stringify(parsed, null, 2)}\n\`\`\``;
  });
  const trimmed = withoutFences.trim();
  if (isDecision(parseJson(trimmed))) return '';
  return trimmed.replace(/(?:^|\n)(\{[\s\S]*\})\s*$/, (whole, candidate: string) => isDecision(parseJson(candidate)) ? '' : whole).trim();
}

export function formatHookPrompt(prompt: string): string {
  const parsed = parseJson(prompt);
  if (parsed !== undefined) return JSON.stringify(parsed, null, 2);
  return prompt.replace(/```json[ \t]*\r?\n([\s\S]*?)```/gi, (whole, content: string) => {
    const value = parseJson(content);
    return value === undefined ? whole : `\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\``;
  });
}

export function hookOutcome(outcome: HookOutcomeKind, detail?: string): { label: string; tone: string; icon: IconName } {
  if (outcome === 'nothing' && detail === 'stopped') return { label: 'Stopped', tone: 'warn', icon: 'circle-slash' };
  if (outcome === 'nothing' && detail?.startsWith('redo limit reached')) return { label: 'Retry limit reached', tone: 'warn', icon: 'circle-alert' };
  const states: Record<HookOutcomeKind, { label: string; tone: string; icon: IconName }> = {
    allowed: { label: 'Allowed', tone: 'ok', icon: 'check' },
    denied: { label: 'Denied', tone: 'err', icon: 'x' },
    asked: { label: 'Asked for approval', tone: 'info', icon: 'circle-help' },
    changed: { label: 'Changed', tone: 'info', icon: 'pencil' },
    redo: { label: 'Sent back', tone: 'info', icon: 'undo' },
    rewritten: { label: 'Rewritten', tone: 'info', icon: 'pencil' },
    noted: { label: 'Note added', tone: 'info', icon: 'check' },
    acted: { label: 'Action taken', tone: 'info', icon: 'check' },
    nothing: { label: 'Completed · no action', tone: 'ok', icon: 'check' },
    skipped: { label: 'Skipped', tone: 'warn', icon: 'circle-slash' },
    failed: { label: 'Hook failed', tone: 'err', icon: 'circle-alert' },
  };
  return states[outcome];
}
