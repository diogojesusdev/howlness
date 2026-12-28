import type { ApprovalMode } from '@howlness/protocol';
import type { IconName } from './icons';

/**
 * The four tool-permission modes, in one place: the composer, the app's Settings and a message's details all show
 * these names, in this order (strictest first). The hints say what `classify` in the engine's `policy.ts` does.
 */
export const APPROVAL_MODES: ReadonlyArray<{ value: ApprovalMode; label: string; icon: IconName; hint: string }> = [
  { value: 'ask', label: 'Always ask', icon: 'message-circle-question', hint: 'Every tool call asks before it runs.' },
  { value: 'safe', label: 'Allow reads', icon: 'shield-check', hint: 'File reads and searches run freely; writes, shell commands and MCP tools ask first.' },
  { value: 'auto', label: 'Auto', icon: 'shield-half', hint: 'Reads, read-only commands and edits in the session folder run freely; a model checks every other call against what you asked for, and asks you when it is unsure.' },
  { value: 'all', label: 'Allow all', icon: 'shield-alert', hint: 'Every tool runs without asking. Always denied patterns and secret paths still apply.' },
];

export const approvalMode = (mode: ApprovalMode) => APPROVAL_MODES.find((item) => item.value === mode) ?? APPROVAL_MODES.find((item) => item.value === 'auto')!;

export const APPROVAL_LABELS = Object.fromEntries(APPROVAL_MODES.map((item) => [item.value, item.label])) as Record<ApprovalMode, string>;
