import type { ApprovalMode, AttachmentRef, ContextTier, CostReview, SentQuote, SessionMode } from '@howlness/protocol';

/** The composer picks a new session inherits from the session it was composed beside (`store.picks`). */
export interface SessionCreatePicks {
  presetId: string | null;
  model: string | null;
  thinking: string;
  contextLimit: number | null;
  contextTier: ContextTier | null;
  mode: SessionMode;
  skills: string[];
  approvals: ApprovalMode | null;
}

/** The payload a caller hands `store.createSession` for a session started with its first prompt. */
export interface SessionCreatePayload {
  prompt: string;
  title?: string;
  presetId?: string | null;
  model?: string | null;
  thinking?: string | null;
  worktree?: boolean;
  kind?: 'session' | 'temporary';
  attachments?: AttachmentRef[];
  skills?: string[];
  quotes?: SentQuote[];
}

export interface SessionCreateInput {
  payload: SessionCreatePayload;
  picks: SessionCreatePicks;
  backend: string;
  quotes: SentQuote[] | undefined;
  sessionId: string;
  draftChange: { change: string; stage: string | null; subject?: string | null } | null;
  draftMcp: string[] | null;
  draftCostReview?: CostReview | null;
  /** false for a session a Next Steps button starts: the engine defaults, never the viewed session's picks. */
  inheritPicks: boolean;
  launchedBy?: string | null;
}

/**
 * The body of `POST /api/scopes/:id/sessions`. A composer session (the default) inherits the picks of the session it
 * was composed beside; a session started from a Next Steps button (`inheritPicks: false`) inherits nothing — the
 * step's own preset/model or the engine's defaults — and records the session that proposed it as `launchedBy`.
 */
export function sessionCreateBody(input: SessionCreateInput): Record<string, unknown> {
  const { payload, picks, quotes, sessionId, inheritPicks } = input;
  const pickedModel = payload.model ?? (inheritPicks ? picks.model : undefined);
  // The saved default model is an OpenRouter ref; never send it to the Copilot backend.
  const model = input.backend === 'copilot' && pickedModel && !pickedModel.startsWith('copilot/') ? null : pickedModel;
  const inherited: Record<string, unknown> = inheritPicks
    ? {
      presetId: payload.presetId ?? picks.presetId,
      thinking: payload.thinking ?? picks.thinking,
      ...(input.backend === 'copilot' ? { contextTier: picks.contextTier } : { contextLimit: picks.contextLimit }),
      mode: picks.mode,
      skills: payload.skills ?? (picks.skills.length ? picks.skills : undefined),
      approvals: picks.approvals,
      ...(input.draftChange ? { openspec: input.draftChange } : {}),
      ...(input.draftMcp?.length ? { mcp: input.draftMcp } : {}),
      ...(input.draftCostReview ? { costReview: input.draftCostReview } : {}),
    }
    : {
      ...(payload.presetId ? { presetId: payload.presetId } : {}),
      ...(payload.thinking ? { thinking: payload.thinking } : {}),
      ...(payload.skills ? { skills: payload.skills } : {}),
    };
  return {
    ...payload,
    quotes,
    sessionId,
    model,
    ...inherited,
    ...(input.launchedBy ? { launchedBy: input.launchedBy } : {}),
  };
}
