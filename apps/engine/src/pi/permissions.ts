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
      const decision = options.classify(toolName, input);
      if (decision !== 'ask') {
        return decision === 'deny'
          ? { block: true, reason: `The user's policy blocks this tool (${toolName}).` }
          : undefined;
      }
      const title = describeTool(toolName, input);
      const answer = await options.request({
        toolName,
        input,
        title,
        runId: options.runId(),
        callId,
      });
      if (answer === 'deny') {
        return {
          block: true,
          reason: 'The user denied this tool call. Do not retry it; explain what you would need or ask another way.',
        };
      }
      return undefined;
    });
  };
}

// Re-exported for callers that imported the policy from here before it became
// backend-neutral (the Copilot adapter imports it from ../policy.js directly).
export { classify as classifyToolCall };
