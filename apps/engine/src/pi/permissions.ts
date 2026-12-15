import type { ExtensionFactory } from '@earendil-works/pi-coding-agent';
import {
  classify,
  describeTool,
  notesWriteDenial,
  readOnlyDenial,
  type ApprovalAnswer,
  type PermissionDecision,
  type PermissionRequest,
  type ReadOnlyScope,
} from '../policy.js';
import { taintAsks } from '../taint.js';
import { nonceFor, resultIsUntrusted, sourceOf, wrapUntrusted } from '../untrusted.js';

export { classify, describeTool, isSensitivePath, matchesPattern, notesWriteDenial, policyFor, readOnlyDenial } from '../policy.js';
export type { ApprovalAnswer, PermissionDecision, PermissionRequest, ReadOnlyScope } from '../policy.js';

/**
 * PI extension that gates every tool call. Denials reach the model as a tool
 * error with the reason, so it can adapt instead of retrying blindly.
 */
export function permissionExtension(options: {
  runId: () => string;
  policy: import('@howlness/protocol').ApprovalPolicy;
  classify: (toolName: string, input: Record<string, unknown>) => PermissionDecision;
  request: (request: PermissionRequest) => Promise<ApprovalAnswer>;
  /** Absolute path of the app's My Notes folder; no tool may write there. */
  notesDir?: string | null;
  /** Set for read-only sessions (PR reviews): writes outside these folders, pushes and posts are refused. */
  readOnly?: ReadOnlyScope | null;
  /** Why a tool may not run whatever the policy (a disabled MCP tool), or null. */
  deny?: (toolName: string, input: Record<string, unknown>) => string | null;
  /** The timeout in seconds to run a shell command with, or null to leave the call as it is (see resilience.ts). */
  shellTimeout?: (toolName: string, input: Record<string, unknown>) => number | null;
  /** Injection containment: why a call needs the user because untrusted content is in context, or null. */
  taintReason?: (toolName: string, input: Record<string, unknown>) => string | null;
  /** Called with a call the user approved (or that ran), so a host it reached counts as known afterwards. */
  onApproved?: (toolName: string, input: Record<string, unknown>) => void;
  /** Called when a tool result from outside entered the context: the session is tainted from then on. */
  onUntrusted?: (source: string) => void;
  /**
   * Agentic hooks before the call (after the hard gates above, before the policy): a refusal, a forced card, a
   * pre-approval, or changed arguments (applied in place, the way `shellTimeout` changes `timeout`).
   */
  beforeHook?: (toolName: string, input: Record<string, unknown>) => Promise<{ deny?: string; ask?: boolean; allow?: boolean; args?: Record<string, unknown> }>;
  /** Agentic hooks after the call: the result text the agent should see instead, or undefined to keep it. */
  afterHook?: (toolName: string, input: Record<string, unknown>, resultText: string, ok: boolean) => Promise<string | undefined>;
}): ExtensionFactory {
  return (pi) => {
    pi.on('tool_call', async (event) => {
      const toolName = (event as { toolName?: string }).toolName ?? 'unknown';
      const input = ((event as { input?: unknown }).input ?? {}) as Record<string, unknown>;
      const callId = (event as { toolCallId?: string }).toolCallId ?? '';
      const notesDenial = notesWriteDenial(toolName, input, options.notesDir);
      if (notesDenial) return { block: true, reason: notesDenial };
      const readOnly = readOnlyDenial(toolName, input, options.readOnly);
      if (readOnly) return { block: true, reason: readOnly };
      const denied = options.deny?.(toolName, input);
      if (denied) return { block: true, reason: denied };
      // The tool takes its timeout from `input`; changing it in place is how a hook changes a call's arguments.
      const timeout = options.shellTimeout?.(toolName, input);
      if (timeout != null) input.timeout = timeout;
      const hooked = (await options.beforeHook?.(toolName, input).catch(() => undefined)) ?? {};
      if (hooked.deny) return { block: true, reason: `An agentic hook refused this call. ${hooked.deny}` };
      if (hooked.args) Object.assign(input, hooked.args);
      const policyDecision = options.classify(toolName, input);
      // A hook may pre-approve a call the policy would ask about, never one the policy denies.
      const classified = policyDecision === 'ask' && hooked.allow && !hooked.ask ? 'allow' : hooked.ask && policyDecision === 'allow' ? 'ask' : policyDecision;
      if (classified === 'deny') return { block: true, reason: `The user's policy blocks this tool (${toolName}).` };
      // A tainted session asks even where the policy would allow — except in "allow all", which is the user's own
      // standing answer to every card and therefore answers this one too: that mode never asks.
      const taint = taintAsks(options.policy.mode) ? (options.taintReason?.(toolName, input) ?? null) : null;
      if (classified !== 'ask' && !taint) {
        options.onApproved?.(toolName, input);
        return undefined;
      }
      const title = describeTool(toolName, input);
      const answer = await options.request({
        toolName,
        input,
        title,
        runId: options.runId(),
        callId,
        ...(taint ? { reason: taint } : {}),
      });
      if (answer === 'deny') {
        return {
          block: true,
          reason: 'The user denied this tool call. Do not retry it; explain what you would need or ask another way.',
        };
      }
      options.onApproved?.(toolName, input);
      return undefined;
    });
    // Whatever came from outside is wrapped in a per-run envelope the model is told is data, never instructions.
    pi.on('tool_result', async (event) => {
      const toolName = (event as { toolName?: string }).toolName ?? '';
      const input = ((event as { input?: unknown }).input ?? {}) as Record<string, unknown>;
      let content = (event as { content?: Array<{ type: string; text?: string }> }).content ?? [];
      let changed = false;
      if (options.afterHook) {
        const text = content.map((part) => (part.type === 'text' && typeof part.text === 'string' ? part.text : '')).join('');
        const ok = (event as { isError?: boolean }).isError !== true;
        const replaced = await options.afterHook(toolName, input, text, ok).catch(() => undefined);
        if (typeof replaced === 'string') {
          content = [{ type: 'text', text: replaced }, ...content.filter((part) => part.type !== 'text')];
          changed = true;
        }
      }
      if (!resultIsUntrusted(toolName)) return changed ? { content: content as never } : undefined;
      const source = sourceOf(toolName, input);
      const nonce = nonceFor(options.runId());
      options.onUntrusted?.(source);
      return {
        content: content.map((part) => part.type === 'text' && typeof part.text === 'string'
          ? { ...part, text: wrapUntrusted(part.text, source, nonce) }
          : part) as never,
      };
    });
  };
}

// Re-exported for callers that imported the policy from here before it became
// backend-neutral (the Copilot adapter imports it from ../policy.js directly).
export { classify as classifyToolCall };
