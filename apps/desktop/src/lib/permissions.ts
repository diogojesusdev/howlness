import type { ApprovalMode } from '@howlness/protocol';
import type { IconName } from './icons';

/**
 * The three tool-permission modes, in one place: the composer, the app's Settings and a message's details all show
 * these names, in this order (strictest first). The hints say what `classify` in the engine's `policy.ts` does.
 */
export const APPROVAL_MODES: ReadonlyArray<{ value: ApprovalMode; label: string; icon: IconName; hint: string }> = [
  { value: 'ask', label: 'Always ask', icon: 'message-circle-question', hint: 'Every tool call asks before it runs.' },
  { value: 'safe', label: 'Allow reads', icon: 'shield-check', hint: 'File reads and searches run freely; writes, shell commands and MCP tools ask first.' },
  { value: 'all', label: 'Allow all', icon: 'shield-alert', hint: 'Every tool runs without asking. Always denied patterns and secret paths still apply.' },
];

export const approvalMode = (mode: ApprovalMode) => APPROVAL_MODES.find((item) => item.value === mode) ?? APPROVAL_MODES[1]!;

export const APPROVAL_LABELS = Object.fromEntries(APPROVAL_MODES.map((item) => [item.value, item.label])) as Record<ApprovalMode, string>;
