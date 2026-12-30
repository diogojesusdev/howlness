import { createHash } from 'node:crypto';
import { fusionTier, modelBelongsTo, modelThinking } from '@howlness/protocol';
import fs from 'node:fs';
import type { HeadlessTurns } from './headless.js';
import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent';
import path from 'node:path';
import type {
  Approval,
  ChangeReport,
  ApprovalDecision,
  ApprovalMode,
  ApprovalPolicy,
  AttachmentRef,
  ConfigChange,
  BackendCapabilities,
  BackendId,
  ChatPayload,
  ContextOption,
  ContextTier,
  GoalStatus,
  HandoffResult,
  BackendSwitchResult,
  MessageOrigin,
  MessageSender,
  ModelInfo,
  OpenSpecSessionTag,
  PromptRef,
  RefCandidate,
  RefGroupId,
  RefInfo,
  PendingConfigField,
  Preset,
  QueuedMessage,
  Question,
  QuestionAnswer,
  RequestSettings,
  RequestUsage,
  Scope,
  SecretRequest,
  SessionBundle,
  SessionKind,
  SessionMetrics,
  SessionMode,
  ReviewCost,
  SpendByBackend,
  ArtifactContent,
  RepoArtifact,
  SessionPlan,
  SessionSkills,
  SessionState,
  SessionContact,
  SessionWait,
  SessionRecovery,
  SessionSummary,
  SkillInfo,
  SkillUse,
  SessionUsage,
  UsageEntry,
  BackgroundCommand,
  SubagentInfo,
  TimelineItem,
  TodoStatus,
  ToolImage,
} from '@howlness/protocol';
import { backendAutoApprover, backendDefaults, canonicalSessionValue, canonicalStageName, extractRefs, findLeakedToolCalls, isQuietReply, mapRefs, parsePrompt, QUIET_REPLY, serializePrompt, settingsHref } from '@howlness/protocol';
import type { TrackerSessionFact, TrackerTarget } from './session-tracker.js';
import type { AgentSession, AgentSessionEvent } from '@earendil-works/pi-coding-agent';
import { deepSeekKey, deepSeekKeyProblem, openRouterKey, openRouterKeyProblem, type SettingsStore } from './config.js';
import { BACKEND_LABELS, BACKEND_NAMES, PI_BACKENDS, backendOfModel, isPiBackend, piModelsFor, type PiBackend } from './backends.js';
import { backoffMs, isTransientError, recoveryOptions, recoveryRefusal, resilienceLimits, shellTimeout, transientNote } from './resilience.js';
import { COPILOT_ONLY, PI_UNAVAILABLE } from './edition.js';
import { friendlyProviderError, providerFailure } from './provider-errors.js';
import { paths, shortId, uuid, VERSION } from './paths.js';
import { CostRecorder, type PiUsage } from './cost-recorder.js';
import { costHint, internals, sessionCost, sessionForAgent, summarize, summaryForAgent, type CostNames, type SessionFacts, type SummaryQuery } from './cost-summary.js';
import { creditsToDollars } from './usage-ledger.js';
import { tokensOfText, type ContextSize } from './cost-split.js';
import { measureExtension } from './pi/measure.js';
import { DailySpendLedger } from './daily-spend.js';
import { headBranchSync, invalidateHeadBranch, repoStatus } from './git.js';
import { ANSWER_RETRY, contextHeader, copilotToolNames, harnessBlock, harnessParts, nextStepsGuidance, nextStepsRetry, personaChangeNote, type HarnessPart, type RepoContext } from './prompts.js';
import type { ScopeStore } from './scopes.js';
import { memberRepo, membersOf, readInstructions, workspaceBlock, workspaceOf } from './multi-repo.js';
import { nowIso, readJson, writeJson } from './store.js';
import { textOfContent, thinkingOfContent, TimelineStore, timelineItemId } from './timeline.js';
import { imageBlocks, imageExtension } from './tool-images.js';
import { failedResultText } from './tool-failure.js';

/** A Copilot session gets the next-steps guidance again with every this-many-th prompt. */
const NEXT_STEPS_REMINDER_EVERY = 4;
import { safeJoin } from './files.js';
import { notesForSession } from './notes.js';
import { fallbackSummary, handoffMaterial, handoffPrompt, HANDOFF_SYSTEM, type HandoffSource } from './handoff.js';
import { previousConversation } from './recap.js';
import { cacheLifetime, rolloverReason } from './rollover.js';
import { trimExtension } from './pi/trim.js';
import { normalizeSecretName, type SecretStore } from './secrets.js';
import { defaultEmoji, firstEmoji } from './emoji.js';
import { askCardsAllowed, DEFAULT_SESSION_MODE, modeGuidance, parseSessionMode, SESSION_MODES, unattendedSession } from './session-mode.js';
import { allSkills, disabledSkillFiles, forceSkillPrompt, listSkills, persistentSkillNames, persistentSkillPrompt, recentSkillNames, restoredSkillPrompt, skillHashes, skillPaths, skillRead } from './skills.js';
import { executeApproachRun, isWorktreePattern, prepareApproach, type ApproachRunHost, type ApproachRunTimelineItem } from './approach-runs.js';
import { builtinCheckList, builtinCheckSpecs, executeCheckRun, gitProvenance, initialEntries, parseRunChecksInput, type CheckProvider, type CheckRunItem, type CheckRunPlan } from './checks/index.js';
import { checkWorktreeBase } from './approach-worktrees.js';
import type { AttachmentStore } from './attachments.js';
import type { ModelHost } from './pi/runtime.js';
import { usableContextLimit, withContextLimit } from './pi/context-window.js';
import { continuationNote, midTaskId, midTaskPrompt } from './mid-task.js';
import { SESSION_INBOX_MESSAGE, withdrawInboxSteer, withdrawSteer } from './pi/session-inbox.js';
import { contextOfSetting } from './context-setting.js';
import { selectHookModel } from './features/hooks/model.js';
import {
  AUTO_APPROVE_SECOND_LOOK, AUTO_APPROVE_SECOND_LOOK_MS, AUTO_APPROVE_SYSTEM, AllowedCalls, AutoApproveTally, autoApproveTimeoutMs, blockedReason, classifierConversation, classifierPrompt, instructionFiles, parseVerdict,
  skipsClassifier, type AutoApproveCall, type AutoDecision, type AutoVerdict,
} from './auto-approve.js';
import { hostsIn, insideWritable, markTainted, newTaint, noteHosts, taintAsks, taintReason, type TaintState } from './taint.js';
import { nonceFor, resultIsUntrusted, sourceOf, wrapUntrusted } from './untrusted.js';
import { classify, permissionExtension, type PermissionRequest } from './pi/permissions.js';
import {
  createCustomTools,
  type ArchiveOutcome,
  type AskSecretReply,
  type AskSecretRequest,
  type AskUserReply,
  type AskUserRequest,
  type MessageDelivery,
  type NextStep,
  type SessionCatalog,
  type SessionPart,
  type SubagentRequest,
  type SubagentResult,
  type ToolHostExtensions,
  type WaitCondition,
} from './pi/tools.js';
import {
  archiveRefusal,
  configureRefusal,
  CoordinationLimits,
  CoordinatorReports,
  diagnosticsText,
  isAppNotification,
  itemText,
  lastAssistantText,
  LeadLocks,
  LEAD_KEPT,
  failureWatchCounts,
  leadRole,
  messageOriginOf,
  messageRefusal,
  notificationRule,
  stopRefusal,
  oneLine,
  parentQuestion,
  renameRefusal,
  senderNote,
  sessionAnswer,
  transcriptText,
  UNLIMITED_IN_WORKSPACE,
  WaitGraph,
  waitReport,
  type CoordinatedSession,
  type ReportContributor,
  type WaitEnd,
} from './coordination.js';
import { mcpExtensionFactories } from './pi/mcp.js';
import { canonicalMcpName, cleanMcpRequest, disabledMcpToolDenial, mcpServerOfTool, sessionDisabledMcpTools, sessionMcpConfig } from './mcp.js';
import { scopeCopilotOff } from './capability-scope.js';
import { listCopilotCli } from './copilot/cli-resources.js';
import { getAgent, listAgents } from './agents.js';
import { artifactFile, sanitizeArtifacts, type SessionArtifact } from './artifacts.js';
import { describeEditor, isTextKind, RepoArtifactStore, storedFilename } from './repo-artifacts.js';
import { copilotHome } from './copilot/resources.js';
import type { ArtifactToolHost } from './artifact-tools.js';
import { MCP_SERVER_NAME, artifactMcpTools, combineMcpTools, ownMcpToolName, type McpToolHost } from './mcp-artifacts.js';
import { quotesPrompt, resolveRefs, suggestRefs, withReferenceTable, type RefAttachment, type RefSources, type SuggestOptions } from './references.js';
import { folderRefSources } from './ref-sources.js';
import { TurnClock, loopLag, pushTurn, sanitizeTurns, turnsText, type TurnRecord } from './turns.js';
import { allowedCatalog, allowsModel, allowedModels, coercionNote, pickAllowedModel } from './model-allow.js';
import { describePlan, emptyPlan, planProgress, planReminder, planResult, PLAN_REMINDER_TOOL_CALLS, PLAN_TOOLS, planBeforeRequestNote, samePlan, sanitizePlan, setGoal as applyGoal, setTodos as applyTodos, shortTitle, stalePlanNudge, staleTodoNote, tickTodo as applyTodoTick, withNotes, workingNotes, PlanWatch } from './plan.js';
import { applyTodoSql, type SqlTodoRows } from './plan-sql.js';
import { createUiTools } from './pi/ui-tools.js';
import { BACKGROUND_RULE, BackgroundCommands, endedNotice, MAX_BACKGROUND_WAKES, MAX_ENDED_COMMANDS } from './background.js';
import { runBackgroundShell } from './pi/background-shell.js';
import type { BackgroundBridge } from './pi/tools.js';
import type { BrowserHost } from './ui/browser.js';
import type { EventHub } from './ws.js';
import { capabilityDetail, capabilityRequest, capabilitySnapshot, capabilitySummary, type CapabilitySnapshot } from './capabilities.js';
import { cliToolDenial, denialForUser } from './cli-tools.js';
import { APPROVAL_MODES, SHELL, UI_TOOLS, approvalGuidance, callPaths, denialReason, describeTool, editsOwnTaskList, heldForJudgement, isRefusedTurnError, loosensApprovals, notesWriteDenial, masterShellDenial, policyFix, policyFor, presetLimits, presetToolDenial, refusedTurnMessage, SIDE_CHAT_BLOCKED, sideChatPreset, type ApprovalOutcome, type PermissionDecision } from './policy.js';
import { readSessionCache, readSessionCalls, readSessionCredits, servedBy } from './copilot/credits.js';
import type { AppSessionData } from './copilot/app-sessions.js';
import { mergePending } from './config-drift.js';
import { logUsage, usageOf } from './usage.js';
import { CopilotRestartError, type CopilotHost } from './copilot/host.js';
import { searchTools, visibleTools, type GatewayServer, type GatewayTransport } from './copilot/lazy-mcp.js';
import type { CopilotSession } from './copilot/session.js';
import { emptyResult, gitActionOf, hookDenyText, hookNoteText, recentConversation, repoOfFolder, toolCommand, toolPaths, type HookEngine, type HookEvent, type HookHost, type HookResult, type HookRow, type HookSession } from './features/hooks/engine.js';
import type { CostHint, CostInternals, CostReview, CostSummary, SessionCost, HookInfo, HookRunSummary, HookTriggerId, SentQuote, SubagentOutcome } from '@howlness/protocol';
import {
  effortFromThinking,
  thinkingFromEffort,
  elicitationContent,
  mapElicitation,
  mapToolName,
  permissionPreview,
  toolArgs,
  windowOf,
  type CopilotElicitationRequest,
  type CopilotEvent,
  type CopilotPermissionRequest,
  type CopilotUsage,
} from './copilot/types.js';


/** A session's openspec tag with its stage under the name the stage has now (an old stored name still means it). */
export function currentStage(tag: OpenSpecSessionTag | null | undefined): OpenSpecSessionTag | null | undefined {
  if (!tag?.stage) return tag;
  const stage = canonicalStageName(tag.stage);
  return stage === tag.stage ? tag : { ...tag, stage };
}

/** A queued message or timeline item with an origin renamed since it was stored; everything else unchanged. */
const withCurrentOrigin = <T extends { from?: string | null }>(item: T): T => {
  const from = item.from ? canonicalSessionValue(item.from) : item.from;
  return from && from !== item.from ? { ...item, from } : item;
};

export function sessionLabel({ openspec, title }: { openspec?: OpenSpecSessionTag | null; title?: string }): string {
  return openspec?.stage ? `${openspec.stage}${openspec.subject ? ` · ${openspec.subject}` : ''} · ${openspec.change}` : title || 'Session';
}

export interface SessionRecord {
  id: string;
  /** How many background commands run now, so the next start of the app knows which sessions lost some. */
  backgroundRunning?: number;
  /** Where untrusted content entered this session (web pages, files, tool output): see taint.ts. Absent when none did. */
  taintedBy?: string[];
  scopeId: string;
  /** OpenSpec stage sessions have no stored title. */
  title?: string;
  /** The user typed this name: the goal of the plan no longer renames the session. */
  titleEdited?: boolean;
  kind: SessionKind;
  state: SessionState;
  /** The one emoji the user sees before the session's name. */
  emoji?: string;
  cwd: string;
  piFile?: string | null;
  /** Which agent loop runs this session; old records were all OpenRouter/PI. */
  backend?: BackendId;
  /** The Copilot CLI's session id, used to resume the conversation. */
  copilotSessionId?: string | null;
  /** The preset prompt was already injected into the first Copilot turn. */
  copilotGreeted?: boolean;
  /** The persona the Copilot CLI last heard its instructions for: another one picked since is sent with the next prompt, also after a restart. */
  copilotPersona?: string;
  /** The CLI lost the conversation (it started a fresh one): the next prompt carries a recap of the chat. */
  copilotRecap?: boolean;
  /** Why the recap is sent: the user rewound the chat to an earlier prompt, or the app moved the session to this backend. */
  copilotRecapReason?: 'lost' | 'rewound' | 'switch' | 'imported' | 'side' | 'rollover' | null;
  /** PI starts a fresh conversation on the next prompt (after a move from another backend): it carries a recap too. */
  piRecap?: boolean;
  /** Why the PI recap is sent: another backend moved it here, it was copied from another session, or Smart compact started a fresh context. */
  piRecapReason?: 'switch' | 'imported' | 'side' | 'rollover' | null;
  /** Why the recap is sent: the user rewound the chat to an earlier prompt, rather than the CLI losing it. */
  copilotRewound?: boolean;
  /**
   * AI credits spent in this session's earlier CLI conversations (before a rewind or a lost resume started a fresh one):
   * the CLI's log counts only the current conversation, so the session's total is this plus what it reports.
   */
  copilotCreditsBefore?: number;
  /** The Copilot desktop app session this one was copied from; the original is never touched. */
  importedFrom?: string | null;
  branch?: string | null;
  worktree?: string | null;
  presetId: string;
  model?: string | null;
  /**
   * A model the user picked mid-turn and chose to apply to the next prompt only, so the
   * turn that is running keeps the model it started with. `#startRun` applies it.
   */
  pendingModel?: string | null;
  /**
   * Settings picked while a turn was running: recorded now, and put in force before the
   * next prompt (or at once by Apply now). `pendingSince` is when the first was picked.
   */
  pendingConfig?: ConfigChange[] | null;
  pendingSince?: string | null;
  /**
   * Who stopped the last run on purpose, while it never finished: `user` for Stop, `apply-now` for the pill that
   * stopped the turn to put the picks in force. Absent on an interrupted turn the engine itself lost.
   */
  stoppedBy?: 'user' | 'apply-now' | null;
  thinking: string;
  contextLimit?: number | null;
  contextTier?: ContextTier | null;
  contextOptions?: ContextOption[];
  skills: string[];
  /** Absent on records that predate modes: they behave as `normal`. */
  mode?: SessionMode;
  /** The mode the model was last told about, so a switch back to `normal` can say so. */
  modeAnnounced?: SessionMode;
  /** Every moment this session used a skill, oldest first. */
  skillUses?: SkillUse[];
  /** Skills the agent pinned with `pin_skill`: kept word for word across compactions and fresh contexts. */
  pinnedSkills?: string[];
  /** Skills the agent unpinned although Configure marks them persistent, so they are not brought back by a read. */
  unpinnedSkills?: string[];
  /** A compaction happened: the next prompt repeats the persistent skills in full. Cleared once it has. */
  skillsReinject?: boolean;
  /** The picked skills whose text this model context already holds (name to a hash of it), so it is not sent on every prompt. */
  skillsSent?: Record<string, string>;
  /** Size of the first call of this model context: what a fresh one costs before any work (Smart compact, ADR-0096). */
  contextBase?: number;
  /** PI: the last tool call whose old output is left out of what the model is sent (see pi/trim.ts). */
  trimmedThrough?: string;
  /** The CLI tools this session ran and the MCP servers it called, folded per command group and per server. */
  cliUses?: UsageEntry[];
  mcpUses?: UsageEntry[];
  parentId?: string | null;
  launchedBy?: string | null;
  /** Leads (Workspace Master, Change Master) that hear every failure of this session; set by watch_session, notify_me and message_session. */
  watchedBy?: string[] | null;
  /** The part of `watchedBy` that asked for it (watch_session, notify_me); the rest is the implicit watch of a plain message_session, which counts only inside the lead's own workspace. */
  watchedAsked?: string[] | null;
  /** How often a lead recovered this session (retry_session, resume_session) since the user last wrote to it. */
  recoveries?: number | null;
  /**
   * Set while a foreground sub-agent blocks the session that started it inside its
   * task call: that session cannot answer a question until the child finishes.
   */
  parentWaits?: boolean | null;
  /** The session this one continues ("Continue on another backend/model"). */
  continuedFrom?: string | null;
  /** A local row whose chat lives on the shared server: the shared session id it opens. */
  sharedId?: string | null;
  /** The session that last sent this one a message with message_session, and when. */
  messagedBy?: string | null;
  messagedAt?: string | null;
  /** The final message of the last finished turn, on one line (the "Finished · …" line). */
  lastResult?: string | null;
  /** Workspace Masters: when the user last wrote to it. */
  requestAt?: string | null;
  reviewId?: string | null;
  /** The review group (ADR-0065) whose comparing session this is. */
  groupId?: string | null;
  /** The OpenSpec change and stage this session was started for (features/openspec). */
  openspec?: OpenSpecSessionTag | null;
  /** On-request MCP servers attached to this session, by name (see sessionMcpConfig). */
  mcp?: string[] | null;
  /** This session's own tool-approval mode; unset means the global settings decide. */
  approvals?: ApprovalMode | null;
  /** Smart compact (ADR-0096): unset means on; only an explicit false turns the automatic fresh context off. */
  smartCompact?: boolean;
  /** When the user deleted this session's history: its cost starts again from there (ADR-0051). */
  costsSince?: string | null;
  /** The cost hint this session has shown (at most one), and whether the user is done with it. */
  costHint?: (CostHint & { done?: boolean }) | null;
  /** A session that reviews costs may read the cost figures of its workspace or the whole app. */
  costReview?: CostReview | null;
  /** When the last turn ended (done, stopped or failed). */
  lastTurnEndedAt?: string | null;
  depth: number;
  temporary?: boolean;
  createdAt: string;
  updatedAt: string;
  archivedAt?: string | null;
  /** Who archived it: `user`, `agent`, or `system:<the rule>`; kept so a mystery archive can be read back. */
  archivedWhy?: string;
  costUsd: number;
  /** AI credits the Copilot CLI reported for this session; unset on other backends. */
  credits?: number | null;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  contextWindow?: number | null;
  contextTokens?: number;
  compactions?: number;
  /** A hidden run of an agentic hook: never listed, opened only from the hook's row. */
  hookRun?: { hookId: string; hookName: string; sessionId: string | null } | null;
  /** A side chat (ADR-0058): the session it was asked beside. Never listed or counted; read-only; goes with its session. */
  sideOf?: string | null;
}

/** The stored attachment numbers: attachment id to a positive whole number; anything else is dropped. */
function sanitizeNumbers(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (value && typeof value === 'object') {
    for (const [id, number] of Object.entries(value as Record<string, unknown>)) {
      if (typeof number === 'number' && Number.isInteger(number) && number > 0) out[id] = number;
    }
  }
  return out;
}

/** The most files one delegation (start_session, message_session, task) carries along by reference. */
const MAX_FORWARDED_ATTACHMENTS = 8;

/** The attachments of a message that have a number, in the shape the reference table needs. */
function numberedAttachments(attachments: AttachmentRef[]): RefAttachment[] {
  return attachments.flatMap((item) => (item.number ? [{ id: item.id, number: item.number, name: item.name, kind: item.kind, mime: item.mime, size: item.size }] : []));
}

interface SessionMeta {
  questions: Question[];
  /** Secret requests of this session: names and what they are for, never a value. */
  secrets: SecretRequest[];
  approvals: Approval[];
  subagents: SubagentInfo[];
  /** Commands the agent runs or ran in the background (background.ts), oldest first. */
  background: BackgroundCommand[];
  /** Messages waiting for the current turn to end, in the user's order. */
  queue: QueuedMessage[];
  /** Session-to-session deliveries awaiting a model boundary; never exposed as editable prompts. */
  inbox: InboxMessage[];
  /** The goal and todo list the agent keeps visible for the user. */
  plan: SessionPlan;
  /** What the agent published to the session's Artifacts tab. */
  artifacts: SessionArtifact[];
  /** What the last turns cost and where the time went (read_session diagnostics). */
  turns: TurnRecord[];
  /** The number each attachment of this session has (#1, #2, …): given once, kept for the life of the session. */
  attachmentNumbers: Record<string, number>;
}

type InboxMessage = QueuedMessage & {
  notifySessionId?: string;
  parentQuestion?: true;
  /** Not worth a turn of its own: it reaches the agent with whatever runs next. */
  quiet?: true;
};

const isSessionDelivery = (item: QueuedMessage): boolean => item.from === 'session' || item.from === 'workspace-master'
  || (item.from === 'app' && !!item.sender?.sessionId);
const inboxTranscriptId = (itemId: string): string => `u_inbox_${itemId}`;

/** One question of an ask_user call waiting for the user, and the call it belongs to. */
interface PendingQuestion {
  question: Question;
  /** The whole call: this question alone, or the batch the wizard walks through. */
  batch: Question[];
  /** Resolves the tool call once for the whole batch; a second call is a no-op. */
  resolve: (reply: AskUserReply) => void;
  /** The caller wants the plain answer (elicitation), not the tool-result wrapper. */
  raw?: boolean;
}

/** A secret request waiting for the user: the request (names only) and the call it resolves. */
interface PendingSecret {
  request: SecretRequest;
  resolve: (reply: AskSecretReply) => void;
}

interface LiveSession {
  record: SessionRecord;
  /** PI session (OpenRouter sessions). */
  session: AgentSession | null;
  /** Copilot CLI session (Copilot sessions). */
  copilot: CopilotSession | null;
  /** The persona in force: the one this session was opened (or last switched) with. `record.presetId` is the one picked. */
  presetId: string;
  /** The mode in force: the one this session was opened (or last switched) with. `record.mode` is the one picked. */
  mode: SessionMode;
  runId: string | null;
  /** The turn whose cost is being recorded, until its clock stops. */
  costRun?: string | null;
  /** PI: what the call in flight carries (pi/measure.ts). */
  contextSize?: ContextSize;
  startMeasured?: boolean;
  running: boolean;
  /** A run is being prepared (before `running` is set): a second start must queue, not race it. */
  starting: boolean;
  settleResolve: (() => void) | null;
  settleReject: ((error: unknown) => void) | null;
  lastText: string;
  /** What a sub-agent said with report_outcome this turn; read and cleared when its spawner's card ends. */
  outcome?: { status: SubagentOutcome; reason: string } | null;
  /** The reasoning of the message being streamed (Copilot reports it as chunks, not as a finished message). */
  thinkingText: string;
  /** Set when the provider failed the turn; the run is reported as an error when PI settles. */
  providerError: string | null;
  /** Engine-level retries of transient provider errors made in this turn, and the pending backoff timer. */
  transientAttempts?: number;
  transientTimer?: ReturnType<typeof setTimeout> | null;
  lastPrompt: string;
  lastAttachments: AttachmentRef[];
  lastQuotes: SentQuote[];
  sessionAllowed: Set<string>;
  /** Injection containment state (taint.ts): untrusted sources seen, and the hosts the session may reach unasked. */
  taint: TaintState;
  /** The CLI's tool calls in flight, so their results can taint the session when they end (see tool.end). */
  copilotTools?: Map<string, { name: string; args: Record<string, unknown>; own: boolean }>;
  /**
   * The questions waiting for an answer, by question id. The questions of one ask_user call
   * (a batch) share `resolve`, so the tool call settles once when the batch is submitted.
   */
  questions: Map<string, PendingQuestion>;
  /** The secret requests waiting for the user, by request id. */
  secrets: Map<string, PendingSecret>;
  approvals: Map<string, { approval: Approval; resolve: (decision: ApprovalDecision) => void }>;
  unsubscribe: () => void;
  meta: SessionMeta;
  /** What PI has accepted as steering for this turn. */
  steering: string[];
  inboxSteerId?: string;
  /** Queue items marked `steering` that PI holds and the agent has not read yet. */
  steered: Set<string>;
  /** `#deliverSteers` is handing messages over: one at a time, so they arrive in order. */
  steerBusy?: boolean;
  /** An answer held for the output hooks when a mid-task message arrived: it leads the turn's final answer. */
  carriedReply?: string;
  /** Set while a send-now aborts the turn, so the queue does not drain into it. */
  holdQueue: boolean;
  /** Stop arrived while the turn was still being prepared (`starting`): do not send it. */
  cancelStart?: boolean;
  /** Only a confirmed cancellation of this exact ACP turn permits the continuation. */
  interrupting?: { cancelled: boolean; revoked: boolean };
  /** The last <session_context> line sent, so an unchanged one is not repeated every turn. */
  lastContext?: string;
  /** The last <multi_repo_workspace> block sent (ADR-0062), so an unchanged one is not repeated every turn. */
  lastWorkspace?: string;
  /** What the agent was last told about approvals: sent again only when the mode or the folders change. */
  lastApprovals?: string;
  /** False when the preset leaves out the plan tools (set_goal, todo_write, todo_tick), so there is no plan to keep in step. */
  canPlan?: boolean;
  /** Copilot needs the engine's MCP endpoint to call the finish check; PI supplies it as a local tool. */
  canSuggest: boolean;
  nextStepsChecked?: boolean;
  nextStepsRetried?: boolean;
  /** The reply row the next-step check kept as the turn's answer (see `isCompleteAnswer`); a quiet final then keeps it. */
  standingReplyId?: string;
  /** A visible, non-quiet answer was published in this turn (`#hasVisibleAnswer`). */
  answerPublished?: boolean;
  statusReports?: Map<string, ChangeReport>;
  /** The turn already heard the correction for a quiet/empty final (see `#askForMissingAnswer`). */
  answerRetried?: boolean;
  /** The model ended a message of this turn with the quiet reply (NO_REPLY): it chose to say nothing. */
  quietFinal?: boolean;
  /** Who wrote the prompt of the running turn (`turnStart.from`): whether a quiet final may end it (`#mustAnswer`). */
  turnFrom?: string;
  /** Copilot prompts since the next-steps guidance last travelled with one: the CLI forgets it in a long chat. */
  promptsSinceGuidance?: number;
  /**
   * The app already asked the model to call a tool it wrote out as text (see #recoverLeakedCalls): once per prompt, as
   * with the plan nudge, so a model that keeps doing it does not loop.
   */
  leakNudged?: boolean;
  /** How long the message that starts the next turn waited in the queue (set by the drain, read by the turn). */
  queuedMs?: number;
  /** The turn that is running: its clock, and what stops listening to the engine's event-loop lag. */
  turn?: TurnClock | null;
  turnLagOff?: (() => void) | null;
  /** What the running turn did besides the plan tools, read once when it ends (see #nudgeStalePlan). */
  turnWork?: TurnWork | null;
  /** Plan nudges that wait for the end of a turn (a changed goal over old steps), outside the user's editable queue. */
  planReminders?: string[];
  /** The rows of Copilot's own `todos` table as its `sql` tool wrote them, mirrored into the plan (see #mirrorSqlTodos). */
  sqlTodos?: SqlTodoRows;
  /** The agent wrote the plan with set_goal / todo_write / todo_tick: its list stays authoritative over the CLI's table. */
  directPlan?: boolean;
  silentPlanTurn?: boolean;
  /** This run was started by a report, not by a report steered into an already-running turn. */
  notificationReply?: boolean;
  /**
   * The app already asked for a plan rewrite during this prompt's turn: once per prompt, so a session that ignores the
   * nudge is not nudged again for the same work. Cleared when the next prompt (not an app one) starts.
   */
  planNudged?: boolean;
  /** What the Copilot CLI answers while it runs a compaction the user asked for; undefined at any other time. */
  compactReply?: string;
  /** When the last model call ended, to tell whether the prompt cache is still warm. */
  lastCallAt?: number;
  /** Tokens of old tool output a trim can still free, so Smart compact does not start over a conversation a trim makes small. */
  trimSpare?: number;
  /** The divider of a fresh context that still waits for the size it started with. */
  rolloverItemId?: string;
  /** Set just before a turn starts: when the request began, who wrote the prompt, how long it queued. */
  turnStart?: { at: number; from?: string; queuedMs?: number } | null;
  /** The settings the running turn's requests run with, snapshotted as each one is put in force. */
  settings?: RequestSettings;
  /** AI credits of the Copilot log already attributed to a message, so a call's share is the delta the CLI wrote. */
  creditsSeen?: number;
  /** Calls in the Copilot log already attributed to a message, so a reply names only the models of its own calls. */
  callsSeen?: number;
  /** Who stops the turn: set by `abort` before it settles, so a deliberate stop is not read as a lost turn. */
  stopBy?: 'user' | 'apply-now';
  /** Tool calls howlness refused in the running Copilot turn, each with why: the CLI stops a turn after a refusal. */
  turnDenials?: string[];
  /** Copilot: commands `start_command` may run once, because the CLI's own permission request was already answered. */
  approvedStarts?: string[];
  /** Copilot: `task` calls that wait for their sub-agent over the engine's MCP endpoint; a Stop of this session ends them. */
  taskCalls?: Set<AbortController>;
  /** Notes agentic hooks left for the agent, sent with its next prompt (the Copilot CLI cannot take them mid-turn). */
  hookNotes?: string[];
  /**
   * A note for the Copilot agent after a refused call, sent once the CLI has ended the turn. `hook` marks the one an
   * agentic hook asked for; the others are howlness's own refusals (auto approval, the policy, a preset), which are not hooks.
   */
  hookFollowUp?: Array<{ text: string; hook: boolean }>;
  /** Copilot: the warnings of refusals in the running turn, held until the turn shows whether it ended on them (one notice, not two). */
  refusalNotices?: string[];
  /** Follow-ups sent after a turn the CLI ended on a refusal, since the user last wrote: capped, so a stubborn agent cannot loop. */
  refusalFollowUps?: number;
  /** A finalization check or before-agent-output hook is trying to settle the turn. */
  hookSettling?: boolean;
  /** The final answer stays private until the finish checks pass. Tool-call commentary is still published live. */
  pendingReply?: Extract<TimelineItem, { kind: 'assistant' }>;
  /**
   * The reply published in this turn while it still stands (no real tool call after it): the model often writes the
   * same answer again after bookkeeping tools (suggest_next_steps), and that repeat replaces this row instead of
   * showing the answer twice.
   */
  lastReply?: { id: string; text: string };
  /** The assistant item that is this turn's final answer (published, or held in `pendingReply`): where `turnMs` goes. */
  finalReplyId?: string;
}

const THINKING = new Set(['off', 'minimal', 'low', 'medium', 'standard', 'high', 'xhigh', 'max']);

/**
 * The effort to keep when a session moves to a model that offers fewer levels: the same one when it has it, else the
 * highest one below it, else the cheapest it has. A model that lists no levels keeps whatever the session had.
 */
function clampThinking(level: string, model: { thinkingLevels?: string[] } | null | undefined): string {
  const offered = model?.thinkingLevels ?? [];
  if (!offered.length || offered.includes(level)) return level;
  const order = [...THINKING];
  for (let index = order.indexOf(level); index >= 0; index -= 1) {
    if (offered.includes(order[index]!)) return order[index]!;
  }
  return offered[0]!;
}
/** The effort of the auto approval's second look: the picked one, but at least medium. */
function secondLookEffort(level: string): string {
  const order = [...THINKING];
  return order.indexOf(level) < order.indexOf('medium') ? 'medium' : level;
}
/** A hand-off summary that takes longer than this is assembled without a model instead. */
const HANDOFF_SUMMARY_TIMEOUT_MS = 120_000;
/** How long a `session.updated` burst is gathered into one publish per session (see `#publishSummary`). */
const SUMMARY_COALESCE_MS = 250;
const MAX_SUBAGENT_DEPTH = 2;
const MAX_SUBAGENTS_PER_SESSION = 3;
/** Where a refusal's reason goes when howlness itself answers the call (its MCP tools), so the agent reads it in the tool's error. */
interface ToldRefusal { reason: string | null }
const USER_DENIED = 'the user denied it on the approval card';
const refusedInBand = (what: 'call' | 'command', told: ToldRefusal): string =>
  `This ${what} was refused: ${(told.reason ?? 'the approval settings do not allow it').replace(/\.\s*$/, '')}. Do not retry it as it was; `
  + (told.reason === USER_DENIED ? 'explain what you would need, or ask.' : 'take another way, or ask the user to run it or to approve it.');
/** Turns in a row the engine restarts, after the CLI ended one on a refused call, to hand the agent the refusal's note. */
const MAX_REFUSAL_FOLLOW_UPS = 3;
/** Tools that change files: a successful call fires the `file-changed` hooks. */
const WRITE_TOOLS = new Set(['write', 'edit', 'multiedit', 'multi_edit', 'apply_patch', 'delete', 'move', 'create', 'str_replace', 'str_replace_editor']);
/** What `auto` means for a hook (AGENTIC-HOOKS.md H6): fast and cheap, smart enough to judge. First present wins. */
const PI_FAST_MODELS = [/^anthropic\/claude-haiku/, /^google\/gemini-[\d.]+-flash(?!-lite)/, /^openai\/gpt-[\d.]+-mini/, /^deepseek\/deepseek-flash/, /^mock\//];
const COPILOT_FAST_MODELS = [/^copilot\/claude-haiku/, /^copilot\/gpt-[\d.]+-mini/, /^copilot\/gemini-[\d.]+-flash/];

/** The first reference matching the earliest pattern; among several, the highest version (they sort as text). */
function fastestModel(refs: string[], patterns: RegExp[]): string | null {
  for (const pattern of patterns) {
    const hits = refs.filter((ref) => pattern.test(ref)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    if (hits.length) return hits[0]!;
  }
  return null;
}
/** A long session can read a skill many times; the panel only needs recent history. */
const MAX_SKILL_USES = 200;

/** What one turn did, for the plan reminders: delegation, and how far it has run since it last wrote the plan. */
interface TurnWork {
  started: number;
  messaged: number;
  /** Tool calls since the last plan write: 0 means the plan was the last thing the turn did (see stalePlanNudge). */
  sincePlan: number;
  /** The required finish check is bookkeeping, not work that makes a plan stale. */
  nextStepCalls?: number;
  /** The turn wrote the plan at all: with nothing since, the plan is what the turn last did, so it is current. */
  wrotePlan: boolean;
  /** Tool calls since the plan footer was last shown or the plan last written: a footer goes out every PLAN_REMINDER_TOOL_CALLS (see #planFooter). */
  sinceFooter?: number;
  /** PI's next response may be a quiet acknowledgement; do not stream it before we know. */
  planReplyPending?: boolean;
  offeredNextSteps?: boolean;
  /** The suggest_next_steps item this turn already wrote: a later call replaces it instead of appending another. */
  nextStepsItemId?: string;
  /** The turn was started by an internal message (howlness's own nudge, hidden from the thread). */
  internal?: boolean;
}

/**
 * Whether a preset can keep a visible plan: it has one of the plan tools (set_goal, todo_write, todo_tick), or it
 * leaves the tool set to the app. A session that cannot write a plan is never asked to (#remindStalePlan, and
 * #nudgeStalePlan when the turn ends), on either backend.
 */
const canPlanWith = (preset: Preset): boolean => !preset.tools?.length
  || preset.tools.includes('set_goal') || preset.tools.includes('todo_write') || preset.tools.includes('todo_tick');

/** Whether a next-steps item is a capability card (request_capability): a control the user must click, not the model's list. */
const isCapabilityCard = (steps: NextStep[]): boolean =>
  steps.length > 0 && steps.every((step) => step.action?.kind === 'capability');

/**
 * A preset's tool list with the siblings that cannot be left out: read_artifacts came after publish_artifact, and a
 * session told to keep its plan current must be able to tick a step (todo_tick). User-facing sessions also need the
 * non-executing finish check.
 */
export function presetToolList(preset: Preset, finishCheck: boolean, subagent = false): string[] | undefined {
  if (!preset.tools?.length) return undefined;
  const tools = [...preset.tools];
  if (finishCheck && !tools.includes('suggest_next_steps')) tools.push('suggest_next_steps');
  // A sub-agent says how its task went (the card of its spawner shows it): the preset cannot leave that out.
  if (subagent && !tools.includes('report_outcome')) tools.push('report_outcome');
  // A preset that can delegate with task can also run the native orchestration patterns and parallel checks.
  if (tools.includes('task') && !tools.includes('run_approach')) tools.push('run_approach');
  if (tools.includes('task') && !tools.includes('run_checks')) tools.push('run_checks');
  if (tools.includes('run_checks') && !tools.includes('check_run_status')) tools.push('check_run_status');
  if (tools.includes('publish_artifact') && !tools.includes('read_artifacts')) tools.push('read_artifacts');
  if (tools.includes('todo_write') && !tools.includes('todo_tick')) tools.push('todo_tick');
  // Background commands are the shell too: an agent that may run commands may run them in the background.
  if (tools.includes('bash')) tools.push(...BACKGROUND_TOOLS.filter((name) => !tools.includes(name)));
  return tools;
}

const BACKGROUND_TOOLS = ['start_command', 'read_command', 'stop_command'];

/** The howlness tools a Copilot session gets over the engine's MCP endpoint (those that are not blocking or UI-bound). */
const COPILOT_MCP_TOOLS = new Set([
  'list_capabilities', 'request_capability',
  'suggest_next_steps', 'link_sessions', 'start_session', 'message_session', 'message_change_master', 'message_workspace_master',
  'rename_session', 'archive_sessions', 'list_sessions', 'read_session', 'read_session_artifacts', 'watch_session',
  'configure_session', 'answer_question', 'openspec_status', 'openspec_run_stage', 'openspec_new_change', 'openspec_repos', 'openspec_related_pr_add', 'openspec_related_pr_remove', 'record_decision', 'record_correction',
  // The visible plan, the emoji, My Notes (read-only) and the agent memory only touch howlness's own state.
  'set_goal', 'todo_write', 'todo_tick', 'set_session_emoji', 'read_my_notes', 'memory_save', 'memory_update', 'memory_delete', 'memory_list',
  // Keeping a skill's instructions across compactions (ADR-0097): it only writes howlness's own record of the session.
  'pin_skill',
  // What the agents know about the user (user-memory.ts): notes and a glossary in howlness's own data folder.
  'user_memory_save', 'user_memory_update', 'user_memory_list', 'glossary_set', 'glossary_list',
  // Public web pages and search, the same two tools PI sessions have.
  'web_search', 'web_fetch',
  // Sub-agents are howlness's own child sessions, listed in the Sub-agents tab (ADR-0085); the CLI's built-in task is switched off.
  'task',
  // Parallel checks with one combined report (ADR-0090): the checks are sub-agents too.
  'run_checks', 'check_run_status',
  // Commands beside the turn (ADR-0054). Starting one is the shell: see #copilotApproval and #gateCopilotStart.
  ...BACKGROUND_TOOLS,
  // Large MCP servers on demand (ADR-0061): only present when a server is loaded that way.
  'mcp_find_tools', 'mcp_call_tool',
  // Only present in a session that reviews costs.
  'read_costs',
]);

const GATEWAY_TOOLS = new Set(['mcp_find_tools', 'mcp_call_tool']);

/**
 * One of the engine's own MCP tools named without its server: a permission request can carry just `set_goal`, where the
 * tool events say `howlness-set_goal`. web_search, web_fetch and task are left out because the CLI has built-ins of those names.
 */
const bareOwnMcpTool = (name: string | undefined): string | null => {
  const bare = (name ?? '').trim().toLowerCase();
  return bare !== 'web_search' && bare !== 'web_fetch' && bare !== 'task' && (COPILOT_MCP_TOOLS.has(bare) || UI_TOOLS.has(bare)) ? bare : null;
};

/** The engine's own MCP tool a Copilot tool call is, by any name or title the CLI gives it. */
export const copilotOwnTool = (call: { name?: string; title?: string }): string | null =>
  ownMcpToolName(call.name) ?? ownMcpToolName(call.title) ?? bareOwnMcpTool(call.name) ?? bareOwnMcpTool(call.title);

const cleanTitle = (text: string): string => String(text ?? '')
  .replace(/^\s*(\[[^\]]+\]\s*)+/, '')
  .replace(/\s+/g, ' ')
  .trim();

/**
 * Tools that only label, annotate or record state, or look up another tool (the Copilot CLI's `tool_search_tool`, the
 * engine's `mcp_find_tools`): a reply written before one of them is still the turn's answer (the chat classifies the
 * same tools in apps/desktop/src/lib/processGroups.ts). After a real tool call a reply is commentary, so a later
 * reply is not a repeat of it.
 */
const BOOKKEEPING_TOOLS = new Set([
  'suggest_next_steps', 'report_outcome', 'set_session_emoji', 'rename_session', 'todo_write', 'todo_tick', 'set_goal',
  'record_decision', 'record_correction', 'glossary_set',
  'memory_save', 'memory_update', 'memory_delete', 'user_memory_save', 'user_memory_update',
  'tool_search_tool', 'mcp_find_tools', 'report_intent',
]);

const isBookkeepingTool = (name: string): boolean => BOOKKEEPING_TOOLS.has(ownMcpToolName(name) ?? name.trim());

/**
 * Whether text written before the next-step check is the turn's finished answer rather than a short note: a
 * `howl-` block, a LANDED / NOT LANDED first line, a long text, or several paragraphs or list items.
 */
export function isCompleteAnswer(text: string): boolean {
  const value = text.trim();
  if (!value || isQuietReply(value)) return false;
  if (/^(NOT )?LANDED\b/.test(value) || /^```howl-/m.test(value)) return true;
  if (value.length < 200) return false;
  if (value.length >= 600) return true;
  return value.split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.)\s)/).filter((part) => part.trim()).length >= 3;
}

/**
 * Whether a reply repeats the one already published in this turn: the same text, or a close rewrite of it (a fixed
 * typo, a reworded sentence, a restated full answer). Models write their whole answer again after
 * suggest_next_steps returns, while a short recap or a new answer shares far fewer words.
 */
export function repeatsReply(previous: string, next: string): boolean {
  const a = previous.trim();
  const b = next.trim();
  if (!a || !b) return false;
  if (a === b) return true;
  const words = (text: string): Set<string> => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const left = words(a);
  const right = words(b);
  if (Math.min(left.size, right.size) < 8) return false;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  const overlap = shared / Math.max(left.size, right.size);
  const length = Math.min(a.length, b.length) / Math.max(a.length, b.length);
  return overlap >= 0.75 && length >= 0.8;
}

/**
 * The short subject of a stage run (see `OpenSpecSessionTag.subject`): one line, single spaces, cut at 80 characters.
 * Absent when there is nothing to say. A record saved before the field existed simply has none.
 */
export function cleanStageSubject(text: unknown): string | undefined {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80).trim();
  return value || undefined;
}

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

/**
 * Why the app's own folder has no Workspace Master: it is where sessions that belong to no repo or folder run,
 * so there is no workspace for one to lead. Exported so the route and the host refuse with the same words.
 */
export const NO_WORKSPACE_MASTER = 'A session with no workspace has no Workspace Master';

/**
 * Extra system-prompt text for a session, added by a feature module at
 * register time (OpenSpec tells tagged sessions about their change). Runs when
 * a session opens; a contributor that has nothing to say returns null.
 */
/** Folders beyond its own that a session works in (an OpenSpec change's code worktrees). */
export type WritableDirsContributor = (record: SessionRecord) => string[];

export type PromptContributor = (session: { record: SessionRecord; scope: Scope | null }) => string | null | undefined;

/**
 * Services a feature module adds to a session's tools (OpenSpec adds
 * `openspec`, which brings the openspec_* tools). Runs when a session opens;
 * return null to add nothing. Later contributors win on the same key.
 */
export type ToolHostContributor = (session: { record: SessionRecord; scope: Scope | null; saveStatus?: (report: ChangeReport) => void }) => ToolHostExtensions | null | undefined;

/** `deleted`: the session is gone; `cleared`: its history was cleared and its own cost and token totals reset. */
export type RemoveReason = 'deleted' | 'cleared';

/**
 * Called with a session just before it is deleted or its history cleared, with the scope's sessions at that moment
 * (see `addRemoveListener`).
 */
export type RemoveListener = (removed: SessionSummary, all: SessionSummary[], reason: RemoveReason) => void;

/** What the contributors add for one session: later ones win on the same key; one that throws adds nothing. */
export function collectToolHostExtensions(
  contributors: ToolHostContributor[],
  session: Parameters<ToolHostContributor>[0],
): ToolHostExtensions {
  const out: ToolHostExtensions = {};
  for (const contributor of contributors) {
    try {
      const extension = contributor(session);
      if (extension?.openspec) out.openspec = extension.openspec;
      if (extension?.memory) out.memory = extension.memory;
      if (extension?.userMemory) out.userMemory = extension.userMemory;
    } catch (error) {
      console.error(`[session] tool host contributor failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return out;
}

/**
 * The PI SDK entry point re-exports the whole CLI and TUI and costs seconds to
 * import. Keeping it out of the module graph lets the HTTP server listen first;
 * opening a session is the only thing that needs it.
 */
type PiSdk = typeof import('@earendil-works/pi-coding-agent');
let piSdk: Promise<PiSdk> | null = null;
const loadPiSdk = (): Promise<PiSdk> => (piSdk ??= import('@earendil-works/pi-coding-agent').then((sdk) => {
  pinPiPackageDir(sdk);
  return sdk;
}));

/**
 * PI finds its own package folder by walking up from its module with an existsSync per level, and asks for it three
 * times each time it builds a system prompt (the README, docs and examples paths), i.e. at the start of every turn.
 * PI_PACKAGE_DIR is its documented override and skips the walk: set to the folder PI found itself, it changes nothing
 * but the work done (about 5 % of the engine's CPU with eight sessions turning over).
 */
export function pinPiPackageDir(sdk: Pick<PiSdk, 'getPackageDir'>, env: NodeJS.ProcessEnv = process.env): void {
  if (env.PI_PACKAGE_DIR) return;
  try {
    const dir = sdk.getPackageDir();
    if (dir) env.PI_PACKAGE_DIR = dir;
  } catch {
    // PI keeps walking, as before
  }
}

export interface SessionHostOptions {
  headless?: HeadlessTurns;
  hub: EventHub;
  timeline: TimelineStore;
  scopes: ScopeStore;
  settings: SettingsStore;
  models: ModelHost;
  /** The locally installed GitHub Copilot CLI backend (second agent loop). */
  copilot: CopilotHost;
  attachments: AttachmentStore;
  /** The user's stored secrets: sessions are told the names, never the values. */
  secrets: SecretStore;
  /** The browser the sessions test their apps in (absent in headless engine tests). */
  ui?: BrowserHost;
  /** Each repo's artifact collection. */
  /** The repos' Artifacts tabs; a private store when omitted (tests). */
  artifacts?: RepoArtifactStore;
  /**
   * The engine's own address (`http://127.0.0.1:<port>`), once it listens: Copilot sessions reach the artifact
   * tools through an MCP endpoint there. Null until then (and in engine tests without a server).
   */
  engineUrl?: () => string | null;
}

/**
 * Owns every agent session: PI session objects, our records, the event stream,
 * questions, approvals, sub-agents and the Workspace Master tools.
 */
/** One line of an artifact list an agent reads. */
function artifactLine(item: RepoArtifact): string {
  const owner = item.sessionId ? `by session ${item.sessionTitle ? `"${item.sessionTitle}" ` : ''}${item.sessionId}${item.orphan ? ' (deleted)' : ''}` : 'by the user';
  const editor = item.lastEditor.by === 'user' ? ` · last edited by the user at ${item.lastEditor.at}` : '';
  return `${item.id} · ${item.title}${item.summary ? ` — ${oneLine(item.summary, 160)}` : ''} · ${item.kind} · ${owner}${editor} · updated ${item.updatedAt}`;
}

/**
 * Tools that put a question or capability card to the user (ADR-0052). Headless turns and autopilot
 * sessions have none: the model asks in its reply instead.
 */
const ASK_CARD_TOOLS = new Set(['ask_user', 'ask_user_secret', 'request_capability']);

/** Item kinds that point at records of the machine they came from: they do not travel in a session bundle. */
const UNPORTABLE_ITEMS = new Set(['hook', 'links']);

/** A deep copy of an exported transcript, with attachment ids swapped for the ones uploaded on the target side. */
function rewriteAttachmentRefs<T>(value: T, map: Map<string, AttachmentRef>): T {
  if (typeof value === 'string') return (map.get(value)?.id ?? value) as unknown as T;
  if (Array.isArray(value)) return value.map((entry) => rewriteAttachmentRefs(entry, map)) as unknown as T;
  if (!value || typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(source)) out[key] = rewriteAttachmentRefs(entry, map);
  if (typeof source.id === 'string' && map.has(source.id)) {
    const replacement = map.get(source.id)!;
    out.id = replacement.id;
    if ('mime' in source && replacement.number != null) out.number = replacement.number;
  }
  return out as T;
}

/** Every attachment the visible history and its answered questions refer to, in the order first seen. */
function bundleAttachmentIds(items: TimelineItem[], questions: Question[]): string[] {
  const ids = new Set<string>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry);
      return;
    }
    if (!value || typeof value !== 'object') return;
    const obj = value as Record<string, unknown>;
    if (typeof obj.id === 'string' && obj.id.startsWith('att_') && typeof obj.name === 'string') ids.add(obj.id);
    for (const entry of Object.values(obj)) visit(entry);
  };
  visit(items);
  visit(questions);
  return [...ids];
}

/** A session bundle's items with live-only states settled: nothing copied here is still running. */
function settleBundleItems(items: TimelineItem[]): TimelineItem[] {
  return items
    .filter((item) => !UNPORTABLE_ITEMS.has(item.kind))
    .map((item) => {
      if (item.kind === 'subagent' && item.state === 'running') return { ...item, state: 'interrupted' as const };
      if (item.kind === 'approach-run' && item.state === 'running') return { ...item, state: 'interrupted' as const };
      if (item.kind === 'check-run' && item.state === 'running') return { ...item, state: 'interrupted' as const };
      return item;
    });
}

function bundleNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

export class SessionHost {
  #headless?: HeadlessTurns;
  #hub: EventHub;
  #timeline: TimelineStore;
  #scopes: ScopeStore;
  #settings: SettingsStore;
  #models: ModelHost;
  #copilot: CopilotHost;
  #attachments: AttachmentStore;
  #secrets: SecretStore;
  #ui?: BrowserHost;
  #artifacts: RepoArtifactStore;
  #engineUrl: () => string | null;
  /** Scopes whose old per-session artifacts were moved into the repo collection. */
  #artifactsMigrated = new Set<string>();
  #records = new Map<string, SessionRecord>();
  #promptContributors: PromptContributor[] = [];
  #writableDirs: WritableDirsContributor[] = [];
  #toolHostContributors: ToolHostContributor[] = [];
  #removeListeners: RemoveListener[] = [];
  #live = new Map<string, LiveSession>();
  #metas = new Map<string, SessionMeta>();
  #dirty = false;
  #saveTimer: NodeJS.Timeout | null = null;
  /** Summaries waiting for the end of the coalescing window (see `#publishSummary`). */
  #summaryPending = new Map<string, SessionRecord>();
  #summaryTimer: ReturnType<typeof setTimeout> | null = null;
  /** The legacy tool's Workspace Master limits, per turn (coordination.ts). */
  #limits = new CoordinationLimits();
  /** Tells Workspace Masters when a session they started or messaged ends a turn. */
  #reports: CoordinatorReports;
  #background: BackgroundCommands;
  /** Turns ended commands started in a row, per session, since the user last wrote to it. */
  #backgroundWakes = new Map<string, number>();
  #opening = new Map<string, Promise<LiveSession>>();
  /** Compactions the user asked for that are running now. A prompt sent meanwhile waits for them (#prepareAndPrompt). */
  #compacting = new Map<string, Promise<void>>();
  #boot: ReturnType<typeof setTimeout>;
  #disposed = false;
  #dailySpendTimer: NodeJS.Timeout | null = null;
  #dailySpendWriteFailed = false;
  #dailyCreditsSeen = new Map<string, number>();
  /** Who waits on whom (wait_for_session), to refuse a wait cycle. */
  #waits = new WaitGraph();
  /** The wait currently holding each session's turn, for the app's "Waiting on …" line (SessionWait). */
  #waiting = new Map<string, SessionWait>();
  /** The `contact` last published per session, so only a change republishes a summary. */
  #contactSeen = new Map<string, string>();
  /** Sessions that were working when the engine last stopped: their leads hear that they were interrupted. */
  #bootInterrupted: string[] = [];
  /** failed session id → the lead its failure was handed to. */
  #failureLead = new Map<string, string>();
  /** session id → the lead recovering it right now. */
  #recovering = new Map<string, string>();
  /** Lead sessions being created, so two callers never make two of the same lead. */
  #leads = new LeadLocks();
  /** Which plan call came last, per session: see PlanWatch. */
  #planWatches = new Map<string, PlanWatch>();
  /** Sub-agents being created, per parent, so parallel task calls respect the cap. */
  #spawning = new Map<string, number>();
  /** Native orchestration runs in flight (`run_approach`), by run id, so Stop and a session stop reach their children. */
  #approachRuns = new Map<string, { sessionId: string; runId: string; controller: AbortController }>();
  /** Parallel checks runs in flight (`run_checks`, ADR-0090), by run id. */
  #checkRuns = new Map<string, { sessionId: string; runId: string; controller: AbortController }>();
  /** A feature that runs some sessions' checks its own way (OpenSpec); the built-in checks otherwise. */
  #checkProvider: CheckProvider | null = null;
  /**
   * Where this host keeps its files, fixed when it is created. The index is written from a timer, so reading
   * `paths` again at write time would follow a data directory that changed in between (a test restoring
   * `HOWLNESS_DATA_DIR`) and put this host's few sessions over the real index.
   */
  readonly #indexFile = paths.sessionIndex();
  readonly #sessionsDir = paths.sessionsDir();
  readonly #dailySpend = new DailySpendLedger();
  /** Every model call, for the cost views (docs/COST-METRICS.md). */
  readonly #costs = new CostRecorder({ session: (id) => this.#records.get(id) ?? null, version: VERSION });

  constructor(options: SessionHostOptions) {
    this.#hub = options.hub;
    this.#headless = options.headless;
    this.#timeline = options.timeline;
    this.#scopes = options.scopes;
    this.#settings = options.settings;
    this.#models = options.models;
    this.#copilot = options.copilot;
    this.#artifacts = options.artifacts ?? new RepoArtifactStore({ sessionExists: (id) => this.hasSession(id) });
    this.#engineUrl = options.engineUrl ?? (() => null);
    this.#attachments = options.attachments;
    this.#secrets = options.secrets;
    this.#ui = options.ui;
    // A daily total saved before per-backend totals existed has no backend of its own: it stays with the backend
    // that is active now rather than disappearing from the top bar on the first run after the update.
    try {
      this.#dailySpend.adoptLegacy(this.#settings.get().backend);
    } catch (error) {
      console.error(`[daily-spend] could not attribute today's earlier total: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.#load();
    this.#background = new BackgroundCommands({
      run: runBackgroundShell,
      dir: path.join(this.#sessionsDir, 'background'),
      changed: (id, command) => this.#backgroundChanged(id, command),
      ended: (id, command) => this.#backgroundEnded(id, command),
    });
    this.#reports = new CoordinatorReports({
      record: (id) => this.#records.get(id) ?? null,
      summary: (id) => {
        const record = this.#records.get(id);
        return record ? this.summary(record) : null;
      },
      items: (id) => this.chat(id).items,
      send: async (id, text, childId) => {
        const child = this.#records.get(childId);
        await this.#receiveSessionMessage(id, text, 'app', child ? this.#senderOf(child) : { sessionId: childId, title: 'Removed session' });
      },
      failureWatchers: (id) => {
        const child = this.#records.get(id);
        if (!child) return [];
        return (child.watchedBy ?? []).filter((leadId) => {
          const lead = this.#records.get(leadId);
          return !!lead && failureWatchCounts(this.#homeOf(lead), this.#homeOf(child), (child.watchedAsked ?? []).includes(leadId));
        });
      },
      failureExtra: (id, leadId, reason) => {
        const record = this.#records.get(id);
        if (!record) return '';
        this.#failureLead.set(id, leadId);
        this.#refreshContacts();
        this.#publishSummary(record);
        return recoveryOptions(reason, record.recoveries ?? 0, this.#resilience().leadRecoveries);
      },
    });
    this.#hub.subscribe((event) => {
      if (event.type === 'run.end') {
        this.#recovering.delete(event.sessionId);
        if (event.reason !== 'error') this.#failureLead.delete(event.sessionId);
        this.#reports.ended(event);
        this.#refreshContacts();
      }
    });
    // Sessions that were working when the engine stopped came back `interrupted`: tell the leads that care, once the
    // engine is up (a lead's own turn may be one of those, so give the rest of the start a moment).
    this.#boot = setTimeout(() => {
      for (const id of this.#bootInterrupted) {
        const record = this.#records.get(id);
        if (record?.state === 'interrupted') this.#reports.interrupted(id);
      }
      this.#bootInterrupted = [];
      for (const record of this.#records.values()) {
        if (!record.archivedAt && !record.stoppedBy && this.#meta(record).inbox.length) void this.#deliverInbox(record);
      }
    }, 4000);
    this.#boot.unref?.();
    this.#scheduleDailySpendRollover();
  }

  todaySpend(): ReviewCost {
    return this.#dailySpend.today();
  }

  todaySpendByBackend(): SpendByBackend {
    return this.#dailySpend.todayByBackend();
  }

  // ---------- Sessions Tracker (ADR-0111) ----------

  /**
   * The short facts of every visible, non-archived session the Sessions Tracker may see. The tracker never reads a
   * conversation: hidden runs, side chats, sub-agents and archived sessions are left out.
   */
  trackerFacts(): TrackerSessionFact[] {
    const facts: TrackerSessionFact[] = [];
    for (const record of this.#records.values()) {
      if (record.hookRun || record.sideOf || record.parentId || record.archivedAt) continue;
      const live = this.#live.get(record.id);
      const meta = live?.meta ?? this.#meta(record);
      const progress = planProgress(meta.plan);
      const scope = this.#scopes.get(record.scopeId);
      const workspace = workspaceOf(this.#scopes, record.scopeId);
      const launcher = record.launchedBy ? this.#records.get(record.launchedBy) : null;
      const openspec = record.openspec ? currentStage(record.openspec) : null;
      facts.push({
        id: record.id,
        title: sessionLabel(record),
        emoji: record.emoji ?? null,
        scopeId: record.scopeId,
        workspace: scope?.label ?? 'Unknown workspace',
        repo: scope?.repo ?? null,
        multiRepo: workspace?.label ?? null,
        backend: record.backend ?? 'openrouter',
        state: live?.running ? 'running' : record.state,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
        lastTurnEndedAt: record.lastTurnEndedAt ?? null,
        messagedAt: record.messagedAt ?? null,
        requestAt: record.requestAt ?? null,
        lastResult: record.lastResult ?? null,
        goalStatus: meta.plan.goal?.status ?? null,
        todosDone: progress.done,
        todosTotal: progress.total,
        openspec: openspec ? { change: openspec.change, stage: openspec.stage, subject: openspec.subject ?? null } : null,
        jiraKey: null,
        reviewLabel: null,
        groupId: record.groupId ?? null,
        reviewId: record.reviewId ?? null,
        leadRole: leadRole(record),
        launchedBy: record.launchedBy ?? null,
        launchedByRole: launcher ? leadRole(launcher) : null,
        launchedByTitle: launcher ? sessionLabel(launcher) : null,
        launchedByRequestAt: launcher?.requestAt ?? launcher?.messagedAt ?? null,
      });
    }
    return facts;
  }

  /** Whether a session is tracked right now: visible and not archived. */
  isTrackedSession(id: string): boolean {
    const record = this.#records.get(id);
    return !!record && !record.hookRun && !record.sideOf && !record.parentId && !record.archivedAt;
  }

  /** The tracker's model on one backend: the saved one while the backend offers and allows it, else the fastest good model. */
  async resolveTrackerModel(backend: BackendId, want: { model: string | null; thinking: string }): Promise<TrackerTarget | null> {
    const settings = this.#settings.get();
    if (want.model && allowsModel(settings, backend, want.model)) {
      const offered = isPiBackend(backend)
        ? !COPILOT_ONLY && !!this.#models.find(want.model)
        : this.#copilot.cachedModels().some((item) => `copilot/${item.id}` === want.model);
      if (offered) return { backend, ref: want.model, thinking: want.thinking };
    }
    const fastest = await this.#fastestModel(backend);
    return fastest ? { ...fastest, thinking: want.thinking } : null;
  }

  /** One time-limited tracker call: a plain model call on PI, a hidden temporary session on Copilot removed afterwards. */
  async runTrackerModel(input: { target: TrackerTarget; system: string; prompt: string; timeoutMs: number }): Promise<{ text: string }> {
    const { target, system, prompt, timeoutMs } = input;
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('the Sessions Tracker call timed out'));
      }, timeoutMs);
    });
    try {
      const answer = await Promise.race([this.#runTrackerCall(target, system, prompt, controller.signal), timedOut]);
      return { text: answer.text };
    } finally {
      clearTimeout(timer);
    }
  }

  async #runTrackerCall(target: TrackerTarget, system: string, prompt: string, signal: AbortSignal): Promise<{ text: string }> {
    if (isPiBackend(target.backend)) {
      const answer = await this.#models.completeText(this.#models.find(target.ref), { system, prompt, signal, reasoning: target.thinking });
      if (answer.costUsd > 0) this.#recordDailySpend({ usd: answer.costUsd }, target.backend);
      this.#costs.own('tracker', null, { backend: target.backend, model: target.ref, usage: answer.usage, ms: answer.ms, system, prompt });
      return { text: answer.text };
    }
    const scopes = this.#scopes.list();
    const scope = scopes.find((item) => !item.internal && !item.background) ?? scopes.find((item) => !item.background) ?? scopes[0] ?? null;
    if (!scope) throw new Error('the Sessions Tracker needs a workspace to run in');
    const child = await this.create({
      scope,
      title: 'Sessions Tracker',
      kind: 'temporary',
      cwd: scope.path,
      presetId: 'read-only',
      model: target.ref,
      thinking: clampThinking(target.thinking, this.#copilot.cachedModels().find((model) => `copilot/${model.id}` === target.ref)),
      backend: target.backend,
      prompt: `${system}\n\n${prompt}`,
      approvals: 'safe',
      wait: true,
      from: 'hook',
      remember: false,
      hookRun: { hookId: 'session-tracker', hookName: 'Sessions Tracker', sessionId: null },
    });
    const onAbort = () => void this.abort(child.record.id);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    try {
      await child.settled;
      const text = this.#live.get(child.record.id)?.lastText ?? lastAssistantText(this.#timeline.list(child.record.id)) ?? '';
      this.#refreshCredits(child.record);
      return { text };
    } finally {
      signal.removeEventListener('abort', onAbort);
      void this.#closeLive(child.record.id).then(() => this.remove(child.record.id)).catch(() => undefined);
    }
  }

  // ---------- costs (docs/COST-METRICS.md) ----------

  readonly #costNames: CostNames = {
    session: (id) => {
      const record = this.#records.get(id);
      return record ? { title: sessionLabel(record), clearedAt: record.costsSince ? Date.parse(record.costsSince) : null } : null;
    },
    workspace: (id) => (id ? this.#scopes.get(id)?.label ?? null : null),
  };

  costs(query: SummaryQuery): CostSummary {
    return summarize(this.#costs.ledger, this.#costNames, query);
  }

  costInternals(backend: BackendId, from: number, to: number): CostInternals {
    return internals(this.#costs.ledger, { backend, from, to, version: VERSION });
  }

  sessionCosts(sessionId: string): SessionCost {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    this.#refreshCredits(record);
    return sessionCost(this.#costs.ledger, this.#costFacts(record));
  }

  #costFacts(record: SessionRecord): SessionFacts {
    const items = this.#timeline.list(record.id);
    let known = 0;
    for (const item of this.#records.values()) {
      if (item.id !== record.id && this.#costs.owner(item).session !== record.id) continue;
      known += item.costUsd + creditsToDollars(item.credits ?? 0);
    }
    return {
      id: record.id,
      backend: record.backend ?? 'openrouter',
      known,
      clearedAt: record.costsSince ? Date.parse(record.costsSince) : null,
      prompts: items.flatMap((item) => (item.kind === 'user' ? [{ id: item.id, at: Date.parse(item.at), text: (item.text || 'Attachment').replace(/\s+/g, ' ').slice(0, 160) }] : [])),
      compactions: items.flatMap((item) => (item.kind === 'compaction' ? [Date.parse(item.at)] : [])),
      smartCompact: record.smartCompact !== false,
      limit: (record.backend === 'copilot' ? record.contextTier : record.contextLimit) ?? null,
      context: record.contextTokens ?? 0,
      window: record.contextWindow ?? null,
    };
  }

  /** The one cost hint of a session, or null. Showing it uses it up: a session never gets a second one. */
  costHint(sessionId: string): CostHint | null {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    if (this.#settings.get().costHints === false || record.parentId || record.hookRun || record.sideOf || record.costReview) return null;
    if (this.#live.get(sessionId)?.running || record.state === 'running') return null;
    if (record.costHint) {
      const { done, ...hint } = record.costHint;
      return done ? null : hint;
    }
    if (!record.lastTurnEndedAt) return null;
    const facts = this.#costFacts(record);
    const expires = (record.backend === 'copilot' ? readSessionCache(record.copilotSessionId)?.expiresAt : null)
      ?? Date.parse(record.lastTurnEndedAt) + cacheLifetime(record.model);
    const { turns } = sessionCost(this.#costs.ledger, facts);
    const hint = costHint(turns, facts, turns[turns.length - 1] ?? null, Date.now() >= expires);
    if (hint) {
      record.costHint = hint;
      this.#save();
    }
    return hint;
  }

  dismissCostHint(sessionId: string): void {
    const record = this.#records.get(sessionId);
    if (!record?.costHint) return;
    record.costHint = { ...record.costHint, done: true };
    this.#save();
  }

  /** The user's mark on an answer; the same mark again takes it back. */
  rateReply(sessionId: string, itemId: string, value: unknown): TimelineItem {
    const item = this.#timeline.list(sessionId).find((entry) => entry.id === itemId);
    if (!this.#records.has(sessionId) || item?.kind !== 'assistant') throw fail('that reply is not in this session', 404);
    if (value !== 1 && value !== -1 && value !== 0) throw fail('the mark must be 1, -1 or 0', 400);
    const { rating: _old, ...rest } = item;
    const marked: TimelineItem = value === 0 ? rest : { ...rest, rating: value };
    this.#timeline.replace(sessionId, marked);
    this.#costs.mark(sessionId, itemId, value);
    this.#hub.publish({ type: 'timeline.item', sessionId, item: marked });
    return marked;
  }

  /** read_costs: only what the review was started for. */
  #readCosts(review: CostReview, input: { view: string; sessionId?: string; from?: string; to?: string; limit?: number }): string {
    const time = (value: string | undefined, fallback: number): number => {
      if (value === undefined) return fallback;
      const at = Date.parse(value);
      if (!Number.isFinite(at)) throw new Error(`"${value}" is not a date`);
      return at;
    };
    const from = time(input.from, review.from);
    const to = time(input.to, review.to);
    if (from >= to) throw new Error('from must be before to');
    const limit = Number.isFinite(input.limit) ? Math.max(1, Math.min(100, Math.floor(input.limit!))) : 20;
    if (input.view === 'internals') return JSON.stringify(this.costInternals(review.backend, from, to));
    if (input.view === 'session') {
      const record = input.sessionId ? this.#records.get(input.sessionId) : null;
      if (!record || (review.level === 'workspace' && record.scopeId !== review.scopeId)) throw new Error('there is no such session in this review');
      return JSON.stringify(sessionForAgent(this.sessionCosts(record.id), limit));
    }
    const days = (to - from) / 86_400_000;
    return JSON.stringify(summaryForAgent(this.costs({
      backend: review.backend, workspace: review.level === 'workspace' ? review.scopeId : null, from, to,
      bucket: days <= 2 ? 'hour' : days <= 62 ? 'day' : 'month',
    }), limit));
  }

  #scheduleDailySpendRollover(): void {
    if (this.#disposed) return;
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    this.#dailySpendTimer = setTimeout(() => {
      this.#publishTodaySpend();
      this.#scheduleDailySpendRollover();
    }, Math.max(1, midnight.getTime() - now.getTime() + 25));
    this.#dailySpendTimer.unref?.();
  }

  #publishTodaySpend(): void {
    this.#hub.publish({
      type: 'today-spend',
      sessionId: '',
      spend: this.#dailySpend.today(),
      byBackend: this.#dailySpend.todayByBackend(),
    });
  }

  #recordDailySpend(spend: ReviewCost, backend: BackendId): boolean {
    try {
      const today = this.#dailySpend.add(spend, backend);
      this.#hub.publish({
        type: 'today-spend',
        sessionId: '',
        spend: today,
        byBackend: this.#dailySpend.todayByBackend(),
      });
      this.#dailySpendWriteFailed = false;
      return true;
    } catch (error) {
      console.error(`[daily-spend] could not save daily spend: ${error instanceof Error ? error.message : String(error)}`);
      if (!this.#dailySpendWriteFailed) {
        this.#dailySpendWriteFailed = true;
        this.#hub.publish({
          type: 'notice',
          sessionId: '',
          level: 'warn',
          text: "Today's spend could not be saved to the daily total. Check the engine log.",
        });
      }
      return false;
    }
  }

  #resilience() {
    return resilienceLimits(this.#settings.get());
  }

  // ---------- persistence ----------

  #load(): void {
    const list = readJson<SessionRecord[]>(this.#indexFile, []);
    // One copy of the index as it was at start, so a bad write by anything can be undone by hand.
    if (list.length) {
      try {
        fs.copyFileSync(this.#indexFile, `${this.#indexFile}.bak`);
      } catch {
        // a backup that cannot be written must not stop the boot
      }
    }
    let changed = false;
    const settleDead: SessionRecord[] = [];
    const wasLive = new Set<string>();
    for (const record of list) {
      if (!record?.id) continue;
      // A stage renamed since this session was stored: the record keeps its stored tag, so migrate it once here;
      // every reader (its tag, its runs, the supersede rule, the tools) sees the stage's current name.
      if (record.openspec?.stage) {
        const tag = currentStage(record.openspec)!;
        if (tag !== record.openspec) {
          record.openspec = tag;
          changed = true;
        }
      }
      if (record.openspec?.stage && ('title' in record || 'titleEdited' in record)) {
        delete record.title;
        delete record.titleEdited;
        changed = true;
      }
      // The Workspace Master was stored as "orchestrator" before the rename: its kind, preset and stored title migrate
      // once here, so the role, the rail's lead card, restore and the tools all read the same record (an old value in a
      // meta file or timeline is mapped where it is read, see `canonicalSessionValue`).
      const kind = canonicalSessionValue(String(record.kind));
      if (kind !== record.kind) {
        record.kind = kind as SessionKind;
        changed = true;
      }
      // The user can no longer rename a Change Master (its agent names it after the feature it drives), so a
      // `titleEdited` flag an older user rename left on the record no longer pins the title: drop it and let the
      // agent's own rename_session keep the name in step with the feature again. The stored title itself is kept.
      if (leadRole(record) === 'change master' && record.titleEdited) {
        delete record.titleEdited;
        changed = true;
      }
      if (record.presetId) {
        const presetId = canonicalSessionValue(record.presetId);
        if (presetId !== record.presetId) {
          record.presetId = presetId;
          changed = true;
        }
      }
      // The modes were merged: a session saved in `grill` (or the older `grilla`) keeps its adversarial
      // instructions, which are now `normal`. The announced mode is migrated too, so it does not read as a change.
      const mode = parseSessionMode(record.mode);
      if (mode && record.mode !== mode) {
        record.mode = mode;
        changed = true;
      }
      const announced = parseSessionMode(record.modeAnnounced);
      if (announced && record.modeAnnounced !== announced) {
        record.modeAnnounced = announced;
        changed = true;
      }
      const title = typeof record.title === 'string' ? record.title : '';
      if (title === 'Orchestrator') {
        record.title = 'Workspace Master';
        changed = true;
      } else if (title.startsWith('Orchestrator · ')) {
        record.title = `Workspace Master${title.slice('Orchestrator'.length)}`;
        changed = true;
      } else if (title.startsWith('Change master · ')) {
        // A Change Master's title says its role in the app's words; capitalize the one saved before the rename.
        record.title = `Change Master${title.slice('Change master'.length)}`;
        changed = true;
      }
      if (record.state === 'running' || record.state === 'needs') wasLive.add(record.id);
      if (record.state === 'running') {
        record.state = 'interrupted';
        changed = true;
      }
      // A turn that was waiting on a question or approval died with the previous process: nothing can
      // answer it any more, so settle the cards (they would keep dead answer controls) and let the
      // user continue the session instead of leaving it stuck on "needs".
      if (record.state === 'needs') {
        record.state = 'interrupted';
        changed = true;
      }
      // Whatever state the index says, no turn of this process is waiting yet: a card still open in the
      // stored metadata (a crash, an older build, a turn that ended without settling) can never be answered.
      settleDead.push(record);
      // Sessions that had skills before the history existed start with what they were given.
      if (!record.skillUses && record.skills?.length) {
        record.skillUses = record.skills.map((name) => ({ at: record.createdAt, name, how: 'picked' as const }));
        changed = true;
      }
      // No task call of this process waits inside a parent anymore, so a resumed child may ask it again.
      if (record.parentWaits) {
        record.parentWaits = null;
        changed = true;
      }
      // Sessions that predate the emoji still get one, so every row has a face. A lead (the Workspace Master, a change
      // master) has none: its role chip is its face, so one saved by an older version is dropped.
      if (leadRole(record)) {
        if (record.emoji) {
          delete record.emoji;
          changed = true;
        }
      } else if (!record.emoji) {
        record.emoji = defaultEmoji(record.kind, record.presetId);
        changed = true;
      }
      this.#records.set(record.id, record);
    }
    this.#bootInterrupted = [...wasLive];
    for (const record of settleDead) {
      const meta = this.#meta(record);
      if (meta.questions.some((item) => !item.answeredAt && !item.dismissedAt)
        || meta.secrets.some((item) => !item.answeredAt && !item.dismissedAt)
        || meta.approvals.some((item) => !item.decision)) {
        this.#settleWaiting(record, meta, nowIso());
      }
      // Tool calls a dead turn left open would count up forever: close them at the moment of the restart.
      if (wasLive.has(record.id)) this.#settleTools(record.id, nowIso());
      // A sub-agent whose turn died with the previous process still says "running" in its launcher's meta and in the
      // thread's card: nothing is working on it, so it is marked interrupted (the same word the session uses) rather
      // than left claiming work that cannot be happening.
      if (this.#settleOrphanSubagents(record, meta, nowIso())) changed = true;
      if (this.#settleOrphanApproachRuns(record.id, nowIso())) changed = true;
      if (this.#settleOrphanCommands(record, meta)) changed = true;
    }
    // Only rewrite the index at boot when a crashed turn or an old history needs fixing.
    if (changed) this.#save();
  }

  /**
   * Background commands of the previous process: they ended with it. The agent is told with its next turn, so it does
   * not count on a dev server that is gone.
   */
  #settleOrphanCommands(record: SessionRecord, meta: SessionMeta): boolean {
    if (!record.backgroundRunning) return false;
    record.backgroundRunning = undefined;
    for (const command of meta.background) {
      if (command.state !== 'running') continue;
      command.state = 'interrupted';
      command.stoppedBy = 'app';
      meta.inbox.push({
        id: shortId('qm'), text: endedNotice(command), createdAt: nowIso(), from: 'app', quiet: true,
        sender: { sessionId: record.id, title: command.name, commandId: command.id },
      });
    }
    this.#saveMeta(record, meta);
    return true;
  }

  // ---------- background commands ----------

  /** A background command started, printed something or ended. Only its start and end are saved. */
  #backgroundChanged(sessionId: string, command: BackgroundCommand): void {
    const record = this.#records.get(sessionId);
    // Closing: the saved state stays "running", which is how the next start knows to tell the agent.
    if (!record || this.#disposed) return;
    const { meta } = this.#metaOf(sessionId);
    const known = meta.background.includes(command);
    if (!known) {
      // Its conversation was cleared while it ran.
      if (command.state !== 'running') return;
      meta.background.push(command);
    }
    if (!known || command.state !== 'running') {
      const ended = meta.background.filter((item) => item.state !== 'running');
      const dropped = new Set(ended.slice(0, Math.max(0, ended.length - MAX_ENDED_COMMANDS)).map((item) => item.id));
      if (dropped.size) {
        meta.background = meta.background.filter((item) => !dropped.has(item.id));
        this.#background.forget([...dropped]);
      }
      record.backgroundRunning = meta.background.length - ended.length || undefined;
      this.#saveMeta(record, meta);
      this.#save();
    }
    this.#hub.publish({ type: 'background', sessionId, command: { ...command } });
  }

  /**
   * Tells the session one of its background commands ended, the way any app notification reaches it: into the running
   * turn, or as a turn of its own when it is idle. It waits while the user has something to answer or pressed Stop.
   * One the user stopped, or one too many in a row with no word from the user, does not start a turn.
   */
  #backgroundEnded(sessionId: string, command: BackgroundCommand): void {
    const record = this.#records.get(sessionId);
    if (!record || record.archivedAt || this.#disposed) return;
    const { meta, live } = this.#metaOf(sessionId);
    let quiet = command.stoppedBy === 'user';
    if (!quiet && !live?.running) {
      const wakes = (this.#backgroundWakes.get(sessionId) ?? 0) + 1;
      this.#backgroundWakes.set(sessionId, wakes);
      quiet = wakes > MAX_BACKGROUND_WAKES;
    }
    const text = endedNotice(command);
    // Several that end before the agent hears of the first make one message.
    const waiting = live?.starting ? undefined : meta.inbox.find((item) => item.sender?.commandId && item.id !== live?.inboxSteerId);
    if (waiting) {
      waiting.text += `\n\n${text}`;
      if (!quiet) waiting.quiet = undefined;
      this.#saveMeta(record, meta);
      void this.#deliverInbox(record);
      return;
    }
    const sender: MessageSender = { sessionId, title: command.name, commandId: command.id };
    void this.#receiveSessionMessage(sessionId, text, 'app', sender, quiet ? { quiet: true } : {})
      .catch((error: unknown) => console.error(`[background] ${record.id}: ${messageOf(error)}`));
  }

  #backgroundCommand(sessionId: string, commandId: string): BackgroundCommand {
    const command = this.#metaOf(sessionId).meta.background.find((item) => item.id === commandId);
    if (!command) throw fail('there is no background command with this id in this session', 404);
    return command;
  }

  /** What a background command printed (the end of it), for the side panel. */
  backgroundOutput(sessionId: string, commandId: string): { command: BackgroundCommand; output: string } {
    const command = this.#backgroundCommand(sessionId, commandId);
    return { command, output: this.#background.output(command.id) };
  }

  async stopBackground(sessionId: string, commandId: string): Promise<BackgroundCommand> {
    const command = this.#backgroundCommand(sessionId, commandId);
    await this.#background.stop(command.id, 'user');
    return command;
  }

  /** Ends a session's commands without telling it and forgets what they printed: its conversation is going away. */
  async #dropBackground(sessionId: string): Promise<void> {
    await this.#background.stopAll(sessionId);
    const { meta } = this.#metaOf(sessionId);
    this.#background.forget(meta.background.map((item) => item.id));
    meta.background = [];
    this.#backgroundWakes.delete(sessionId);
  }

  #backgroundTools(record: SessionRecord): BackgroundBridge {
    const list = () => this.#metaOf(record.id).meta.background;
    const find = (id: string) => list().find((item) => item.id === id) ?? null;
    return {
      list,
      start: async (input, signal) => {
        const command = this.#background.start(record.id, record.cwd, input);
        await this.#background.settle(command.id, 2500, signal);
        return { command, output: this.#background.output(command.id) };
      },
      read: (id) => {
        const command = find(id);
        return command ? { command, output: this.#background.output(id) } : null;
      },
      stop: async (id) => {
        const command = find(id);
        return command && await this.#background.stop(id, 'agent') ? command : null;
      },
    };
  }

  /**
   * Sub-agents a restart or crash left behind: their entry still says `running` and the child's own session came back
   * interrupted. The card in the thread and the launcher's meta are rewritten together, so nothing shows a sub-agent
   * that cannot be working, and the reader sees it ended (interrupted) instead of the block vanishing.
   */
  #settleOrphanSubagents(record: SessionRecord, meta: SessionMeta, at: string): boolean {
    let changed = false;
    for (const subagent of meta.subagents) {
      if (subagent.state !== 'running' || this.#live.get(subagent.childId)?.running) continue;
      subagent.state = 'interrupted';
      subagent.reason ??= 'the app stopped while it ran';
      subagent.endedAt ??= at;
      changed = true;
      const item = this.#timeline.list(record.id).find((entry) => entry.kind === 'subagent' && entry.childId === subagent.childId);
      this.#timeline.replace(record.id, {
        kind: 'subagent',
        id: `sa_${subagent.childId}`,
        at: item?.at ?? subagent.startedAt,
        childId: subagent.childId,
        name: subagent.name,
        task: subagent.task,
        state: 'interrupted',
        outcome: subagent.outcome ?? null,
        reason: subagent.reason,
        text: subagent.text ?? 'The app stopped while the sub-agent ran, so it never finished. What it had done is in its own session.',
      });
    }
    if (changed) this.#saveMeta(record, meta);
    return changed;
  }

  /** Approach runs a restart or crash left saying `running`: nothing is working on them, so they read interrupted with what they had. */
  #settleOrphanApproachRuns(sessionId: string, at: string): boolean {
    let changed = false;
    for (const item of this.#timeline.list(sessionId)) {
      if (item.kind !== 'approach-run' || item.state !== 'running') continue;
      const participants = item.participants.map((participant) => (participant.state === 'running' ? { ...participant, state: 'interrupted' as const, summary: participant.summary ?? 'The app stopped while it ran' } : participant));
      this.#timeline.replace(sessionId, { ...item, state: 'interrupted', endedAt: item.endedAt ?? at, error: item.error ?? 'the app stopped while the run was running', participants });
      changed = true;
    }
    for (const item of this.#timeline.list(sessionId)) {
      if (item.kind !== 'check-run' || item.state !== 'running') continue;
      const checks = item.checks.map((entry) => (entry.state === 'running' || entry.state === 'queued' ? { ...entry, state: 'stopped' as const, summary: entry.summary ?? 'The app stopped while it ran' } : entry));
      this.#timeline.replace(sessionId, { ...item, state: 'interrupted', endedAt: item.endedAt ?? at, error: item.error ?? 'the app stopped while the checks ran', checks });
      changed = true;
    }
    return changed;
  }

  /**
   * The index is written at most a few times a second, not on every event: with
   * several sessions streaming, usage and state updates used to rewrite the whole
   * file synchronously for each message and each turn boundary.
   */
  #save(): void {
    this.#dirty = true;
    if (this.#saveTimer) return;
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = null;
      this.#flush();
    }, 200);
    this.#saveTimer.unref?.();
  }

  #flush(): void {
    if (!this.#dirty) return;
    this.#dirty = false;
    writeJson(this.#indexFile, [...this.#records.values()], false);
  }

  #meta(record: SessionRecord): SessionMeta {
    const cached = this.#metas.get(record.id);
    if (cached) {
      // Older meta files (and queues from a previous engine) may predate a field.
      if (!Array.isArray(cached.queue)) cached.queue = [];
      if (!cached.plan) cached.plan = emptyPlan();
      if (!Array.isArray(cached.artifacts)) cached.artifacts = [];
      if (!Array.isArray(cached.turns)) cached.turns = [];
      if (!cached.attachmentNumbers || typeof cached.attachmentNumbers !== 'object') cached.attachmentNumbers = {};
      return cached;
    }
    const stored = readJson<Partial<SessionMeta>>(this.#metaFile(record.id), {});
    const queue = Array.isArray(stored.queue) ? stored.queue : [];
    const legacy = queue.filter(isSessionDelivery);
    const inbox = Array.isArray(stored.inbox) ? stored.inbox : [];
    // The receipt row is written before removing the inbox item. Recover without replaying an acknowledged item.
    const delivered = inbox.length ? new Set(this.#timeline.list(record.id).map((item) => item.id)) : null;
    const pending = inbox.filter((item) => !delivered?.has(inboxTranscriptId(item.id)));
    const legacyIds = new Set(legacy.map((item) => item.id));
    const meta: SessionMeta = {
      questions: stored.questions ?? [],
      secrets: stored.secrets ?? [],
      approvals: stored.approvals ?? [],
      subagents: stored.subagents ?? [],
      background: Array.isArray(stored.background) ? stored.background : [],
      // A queued message written before the rename carries `from: 'orchestrator'`: read it as the Workspace Master's.
      queue: (legacy.length ? queue.filter((item) => !isSessionDelivery(item)) : queue).map((item) => ({ ...withCurrentOrigin(item), steering: undefined })),
      inbox: [...legacy, ...pending.filter((item) => !legacyIds.has(item.id))].map((item) => withCurrentOrigin(item)),
      plan: sanitizePlan(stored.plan),
      artifacts: sanitizeArtifacts(stored.artifacts),
      turns: sanitizeTurns(stored.turns),
      attachmentNumbers: sanitizeNumbers(stored.attachmentNumbers),
    };
    this.#metas.set(record.id, meta);
    if (legacy.length || inbox.length !== pending.length) this.#saveMeta(record, meta);
    this.#migrateLegacyArtifacts(record, meta);
    return meta;
  }

  #saveMeta(record: SessionRecord, meta: SessionMeta): void {
    this.#metas.set(record.id, meta);
    writeJson(this.#metaFile(record.id), meta);
  }

  #metaFile(id: string): string {
    return path.join(this.#sessionsDir, `${id}.meta.json`);
  }

  // ---------- hooks ----------

  /**
   * Adds system-prompt text for sessions that open from now on. PI sessions get
   * it in their system prompt; Copilot CLI sessions (no system prompt over ACP)
   * get it before their first turn, next to the preset prompt.
   */
  addPromptContributor(contributor: PromptContributor): () => void {
    this.#promptContributors.push(contributor);
    return () => {
      this.#promptContributors = this.#promptContributors.filter((item) => item !== contributor);
    };
  }

  /** Adds folders a session may write in like its own; asked again for each call, since a change gets worktrees as it goes. */
  addWritableDirs(contributor: WritableDirsContributor): () => void {
    this.#writableDirs.push(contributor);
    return () => {
      this.#writableDirs = this.#writableDirs.filter((item) => item !== contributor);
    };
  }

  /**
   * Tells `listener` about every session just before it is deleted or its
   * history is cleared and its own cost and token totals reset, with the
   * scope's sessions at that moment (the session itself and its parent chain
   * included, a deleted or cleared session's sub-agents already gone). Feature
   * modules use it to keep what the session leaves behind, such as its cost.
   */
  addRemoveListener(listener: RemoveListener): () => void {
    this.#removeListeners.push(listener);
    return () => {
      this.#removeListeners = this.#removeListeners.filter((item) => item !== listener);
    };
  }

  #notifyRemoved(record: SessionRecord, reason: RemoveReason): void {
    if (!this.#removeListeners.length) return;
    const removed = this.summary(record);
    const all = this.summaries(record.scopeId);
    for (const listener of this.#removeListeners) {
      try {
        listener(removed, all, reason);
      } catch (error) {
        console.error(`[session] remove listener failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  #contributedPrompt(record: SessionRecord): string[] {
    if (!this.#promptContributors.length) return [];
    const scope = this.#scopes.get(record.scopeId);
    const out: string[] = [];
    for (const contributor of this.#promptContributors) {
      try {
        const text = contributor({ record, scope })?.trim();
        if (text) out.push(text);
      } catch (error) {
        console.error(`[session] prompt contributor failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return out;
  }

  /**
   * Adds tool services for sessions that open from now on (see
   * `ToolHostContributor`). PI sessions only: the Copilot CLI backend does not
   * get howlness's custom tools.
   */
  addToolHostContributor(contributor: ToolHostContributor): () => void {
    this.#toolHostContributors.push(contributor);
    return () => {
      this.#toolHostContributors = this.#toolHostContributors.filter((item) => item !== contributor);
    };
  }

  /**
   * Adds to the report a Workspace Master gets when a session it started or
   * messaged ends a turn (OpenSpec names the stage and adds the change's digest).
   */
  addReportContributor(contributor: ReportContributor): () => void {
    return this.#reports.addContributor(contributor);
  }

  // ---------- agentic hooks (features/hooks) ----------

  #hooks: HookEngine | null = null;
  /** Blocks of the `auto` mode's classifier per session, so a stuck agent hands over to the card (ADR-0057). */
  #autoTally = new AutoApproveTally();
  /** What it allowed already, so a repeated call does not wait for the same answer again (ADR-0095). */
  #autoAllowed = new AllowedCalls();

  /** Turns agentic hooks on: from now on every trigger point asks the engine. */
  setHooks(engine: HookEngine | null): void {
    this.#hooks = engine;
  }

  /** A session as hooks see it; null for a hook's own run, so hooks never fire inside hooks. */
  #hookSession(record: SessionRecord): HookSession | null {
    if (record.hookRun) return null;
    const scope = this.#scopes.get(record.scopeId);
    const scopePath = scope?.path ?? record.cwd;
    const internal = !!scope && this.#scopes.isInternal(scope);
    const repo = scope?.kind === 'repo' && scope.host && scope.repo ? `${scope.host}/${scope.repo}`.toLowerCase() : repoOfFolder(scopePath) ?? repoOfFolder(record.cwd);
    return {
      id: record.id,
      title: sessionLabel(record),
      kind: record.kind,
      subagent: !!record.parentId,
      scopeId: record.scopeId,
      scopePath,
      workspace: scope?.label ?? '',
      internal,
      repo,
      cwd: record.cwd,
      branch: record.branch ?? null,
      agent: record.presetId,
      model: record.model ?? null,
      backend: record.backend ?? 'openrouter',
      costUsd: record.costUsd,
      credits: record.credits ?? null,
      createdAt: record.createdAt,
      openspec: !!record.openspec,
    };
  }

  /** Fires a trigger for a session; never throws, and returns nothing to do when no hook applies. */
  async #fireHooks(record: SessionRecord, event: Omit<HookEvent, 'session'>): Promise<HookResult> {
    const engine = this.#hooks;
    if (!engine || !engine.any(event.trigger, record.scopeId)) return emptyResult();
    const session = this.#hookSession(record);
    if (!session) return emptyResult();
    try {
      return await engine.fire({ ...event, session });
    } catch {
      return emptyResult();
    }
  }

  /** The same, for triggers nothing waits on; the notes its hooks leave still reach the agent. */
  #fireHooksLater(record: SessionRecord, event: Omit<HookEvent, 'session'>): void {
    if (!this.#hooks?.any(event.trigger, record.scopeId)) return;
    void this.#fireHooks(record, event).then((result) => {
      const live = this.#live.get(record.id);
      if (live) this.#hookNotes(live, result.context);
    });
  }

  /** The tool-call part of a hook event, from a call's name and arguments. */
  #hookTool(name: string, args: Record<string, unknown>, extra: { result?: string; ok?: boolean } = {}): NonNullable<HookEvent['tool']> {
    const command = toolCommand(name, args);
    return { name, args, ...(command ? { command } : {}), paths: toolPaths(args), ...extra };
  }

  /**
   * The hooks before a tool runs: `before-tool-call`, and `git-before-commit` / `git-before-push` when the shell runs
   * those. A refusal comes back as its reason; a note the hooks leave is handed to the agent.
   */
  async #hooksBeforeTool(live: LiveSession, name: string, args: Record<string, unknown>): Promise<{ deny?: string; denyReason?: string; ask?: boolean; allow?: boolean; args?: Record<string, unknown> }> {
    if (!this.#hooks) return {};
    const tool = this.#hookTool(name, args);
    const text = `${tool.command ?? ''}\n${JSON.stringify(args)}`;
    const results: HookResult[] = [await this.#fireHooks(live.record, { trigger: 'before-tool-call', tool, text })];
    const git = gitActionOf(tool.command);
    if (!results[0]!.deny && (git === 'commit' || git === 'push')) {
      results.push(await this.#fireHooks(live.record, { trigger: git === 'commit' ? 'git-before-commit' : 'git-before-push', tool, text }));
    }
    // `deny` is what the agent reads (with where to switch the hook off); `denyReason` is the plain reason.
    const out: { deny?: string; denyReason?: string; ask?: boolean; allow?: boolean; args?: Record<string, unknown> } = {};
    for (const result of results) {
      this.#hookNotes(live, result.context);
      if (result.deny && !out.deny) {
        out.deny = hookDenyText(result.deny);
        out.denyReason = result.deny.reason;
      }
      if (result.ask) out.ask = true;
      if (result.allow) out.allow = true;
      if (result.args) out.args = { ...(out.args ?? {}), ...result.args };
    }
    return out;
  }

  /** Notes hooks left for the agent: PI hears them at once (steering), Copilot with its next prompt. */
  #hookNotes(live: LiveSession, notes: string[]): void {
    if (!notes.length) return;
    const text = hookNoteText(notes);
    if (live.session && live.running) {
      live.session.steer(text).catch(() => {
        (live.hookNotes ??= []).push(...notes);
      });
      return;
    }
    (live.hookNotes ??= []).push(...notes);
  }

  /** After a tool ran: `after-tool-call`, `file-changed` for a write, and `git-branch-changed` for a switch. */
  async #hooksAfterTool(live: LiveSession, name: string, args: Record<string, unknown>, resultText: string, ok: boolean, branchBefore: string | null): Promise<string | undefined> {
    if (!this.#hooks) return undefined;
    const tool = this.#hookTool(name, args, { result: resultText, ok });
    const after = await this.#fireHooks(live.record, { trigger: 'after-tool-call', tool, text: `${tool.command ?? ''}\n${resultText}` });
    this.#hookNotes(live, after.context);
    if (ok && tool.paths.length && WRITE_TOOLS.has(name.toLowerCase())) {
      const changed = await this.#fireHooks(live.record, { trigger: 'file-changed', tool, text: tool.paths.join('\n') });
      this.#hookNotes(live, changed.context);
    }
    if (ok && gitActionOf(tool.command) === 'switch' && this.#hooks.any('git-branch-changed', live.record.scopeId)) {
      const now = headBranchSync(live.record.cwd, { fresh: true });
      if (now && now !== branchBefore) {
        const moved = await this.#fireHooks(live.record, { trigger: 'git-branch-changed', branch: { from: branchBefore, to: now }, tool });
        this.#hookNotes(live, moved.context);
      }
    }
    return after.result;
  }

  /** What the agentic hooks need from sessions: implemented here, wired by main.ts. */
  hookHost(extra: { writeMemory: HookHost['writeMemory']; runCommand: HookHost['runCommand']; diff: HookHost['diff'] }): HookHost {
    return {
      runModel: (input) => this.#runHookModel(input),
      runCommand: extra.runCommand,
      diff: extra.diff,
      writeMemory: extra.writeMemory,
      notify: (sessionId, hook, text) => {
        this.#hub.publish({ type: 'hook.notify', sessionId: sessionId ?? '', hook, text });
      },
      addTodos: (sessionId, todos) => {
        const record = this.#records.get(sessionId);
        if (!record) return;
        const meta = this.#meta(record);
        const existing = meta.plan.todos.map((todo) => ({ id: todo.id, content: todo.content, status: todo.status }));
        const added = todos.map((content) => ({ content, status: 'pending' as TodoStatus }));
        const next = { ...meta.plan, todos: applyTodos(meta.plan.todos, [...existing, ...added]) };
        if (samePlan(meta.plan, next)) return;
        meta.plan = next;
        this.#saveMeta(record, meta);
        this.#publishPlan(record, meta.plan);
      },
      sendMessage: async (sessionId, text, hook) => {
        await this.message(sessionId, text, [], { from: 'hook', note: `Sent by the agentic hook "${hook}".` });
      },
      startSession: async (scopeId, prompt, hook) => {
        const scope = this.#scopes.get(scopeId);
        if (!scope) throw fail('the workspace is gone', 404);
        await this.create({ scope, title: `${hook}: ${prompt.slice(0, 50)}`, prompt, from: 'hook' });
      },
      createArtifact: (sessionId, scopeId, title, text) => {
        const filename = `${title.replace(/[^\w-]+/g, '-').slice(0, 60)}.md`;
        if (sessionId && this.#records.has(sessionId)) {
          this.publishArtifact(sessionId, { title, content: text, filename });
          return;
        }
        // A scheduled hook has no session: the artifact goes straight to the workspace's collection.
        this.#artifacts.publish(scopeId, { title, content: text, filename }, { by: 'ai', sessionId: null, sessionTitle: title });
      },
      switchModel: async (sessionId, model) => {
        const record = this.#records.get(sessionId);
        if (!record) return;
        await this.configure(sessionId, { model, modelTiming: 'defer' });
      },
      compact: async (sessionId) => {
        const live = this.#live.get(sessionId);
        if (!live) return;
        if (live.session) await live.session.compact().catch(() => undefined);
        else if (live.copilot && !live.running) await live.copilot.prompt('/compact').catch(() => undefined);
      },
      pause: (sessionId) => this.abort(sessionId),
      retry: (sessionId) => this.retry(sessionId),
      recordRuns: (sessionId, trigger, runs, row) => this.#recordHookRuns(sessionId, trigger, runs, row),
      note: (sessionId, notes) => {
        const live = this.#live.get(sessionId);
        if (live) this.#hookNotes(live, notes);
      },
    };
  }

  /**
   * One chat row per trigger that ran hooks. It appears when they start, so the chat shows them running, and is
   * rewritten in place as each one ends.
   */
  #recordHookRuns(sessionId: string, trigger: HookTriggerId, runs: HookRunSummary[], row: HookRow): void {
    if (!this.#records.has(sessionId)) return;
    const item: TimelineItem = {
      kind: 'hook', id: row.itemId, at: row.startedAt, trigger, runs, startedAt: row.startedAt, waited: row.waited,
      ...(row.endedAt ? { endedAt: row.endedAt } : {}),
    };
    this.#timeline.replace(sessionId, item);
    this.#hub.publish({ type: 'timeline.item', sessionId, item });
  }

  /**
   * The hook's model: one call with no tools on PI when it needs none, else a hidden session (on the backend its model
   * belongs to) that runs the hook's prompt with the tools its setting allows and is stopped when the hook times out.
   */
  async #runHookModel(input: Parameters<HookHost['runModel']>[0]): ReturnType<HookHost['runModel']> {
    const { hook, system, event, signal } = input;
    let { prompt } = input;
    const backend = event.session?.backend ?? this.#settings.get().backend ?? 'openrouter';
    const target = await this.#hookModel(hook, backend);
    if (!target) throw new Error(backend === 'copilot'
      ? 'No Copilot model is available for hooks. Sign in to Copilot and check that a model is available.'
      : 'no model is available for hooks (add an OpenRouter or DeepSeek key, or sign in to Copilot)');
    // Context check reads the session's recent conversation; on Copilot it runs as a Quick check (H9).
    const mode = input.mode === 'context-check' && !isPiBackend(target.backend) ? 'oneshot' : input.mode;
    if (isPiBackend(target.backend) && mode !== 'session') {
      if (mode === 'context-check' && event.session) {
        const conversation = recentConversation(this.#timeline.list(event.session.id), Math.max(8_000, hook.contextLimit) * 2);
        if (conversation) prompt = `${prompt}\n\n<session_conversation>\n${conversation}\n</session_conversation>`;
      }
      const model = withContextLimit(this.#models.find(target.ref), Math.max(8_000, hook.contextLimit));
      const answer = await this.#models.completeText(model, { system, prompt, signal });
      if (answer.costUsd > 0) this.#recordDailySpend({ usd: answer.costUsd }, target.backend);
      this.#costs.own('hook', event.session ? this.#records.get(event.session.id) ?? null : null, { backend: target.backend, model: target.ref, usage: answer.usage, ms: answer.ms, system, prompt });
      return { text: answer.text, costUsd: answer.costUsd, model: target.ref, contextWindow: (model as { contextWindow?: number }).contextWindow };
    }
    const parent = event.session ? this.#records.get(event.session.id) ?? null : null;
    const scope = this.#scopes.get(event.session?.scopeId ?? event.scope?.scopeId ?? '') ?? this.#scopes.list().find((item) => item.internal) ?? null;
    if (!scope) throw new Error('hooks need a workspace to run a session in');
    const cwd = parent?.cwd ?? scope.path;
    const child = await this.create({
      scope,
      title: `Hook · ${hook.name}`,
      kind: 'temporary',
      cwd,
      presetId: hook.agent || (hook.tools === 'session' ? undefined : 'read-only'),
      model: target.ref,
      thinking: hook.effort,
      ...(isPiBackend(target.backend) ? { contextLimit: hook.contextLimit } : {}),
      backend: target.backend,
      prompt: `${system}\n\n${prompt}`,
      // `none` and `read-only` run the read-only preset, which has no tool that writes; `session` works like the session.
      approvals: hook.tools === 'session' ? parent?.approvals ?? null : 'safe',
      mode: parent?.mode,
      wait: true,
      from: 'hook',
      hookRun: {
        hookId: hook.id,
        hookName: hook.name,
        sessionId: parent?.id ?? null,
      },
    });
    const onAbort = () => void this.abort(child.record.id);
    signal.addEventListener('abort', onAbort, { once: true });
    let refusedTool = false;
    try {
      await child.settled;
    } catch (error) {
      // A hook that is not given a session's tools may still reach for one: the Copilot CLI ends its turn on the refusal,
      // which says nothing about the hook's judgement, so it is "no decision" and the session carries on.
      if (hook.tools === 'session' || !isRefusedTurnError(error instanceof Error ? error.message : String(error))) throw error;
      refusedTool = true;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
    const live = this.#live.get(child.record.id);
    const text = refusedTool ? '' : live?.lastText ?? lastAssistantText(this.#timeline.list(child.record.id)) ?? '';
    this.#refreshCredits(child.record);
    // A hidden run keeps its transcript (the hook row opens it) but not its process.
    void this.#closeLive(child.record.id);
    return {
      text, costUsd: child.record.costUsd, model: child.record.model ?? target.ref, childSessionId: child.record.id,
      effort: child.record.thinking, contextWindow: child.record.contextWindow, contextTier: child.record.contextTier,
      credits: child.record.credits,
    };
  }

  /** `auto` is the fastest good model the backend offers (AGENTIC-HOOKS.md H6). */
  async #hookModel(hook: HookInfo, backend: BackendId): Promise<{ backend: BackendId; ref: string } | null> {
    return selectHookModel(hook.model, backend, (backend) => this.#fastestModel(backend));
  }

  /** The fastest good model a backend offers, or null when it offers none (not signed in, no key). */
  async #fastestModel(backend: BackendId): Promise<{ backend: BackendId; ref: string } | null> {
    if (isPiBackend(backend)) {
      if (COPILOT_ONLY || !this.#models.runtime) return null;
      const listed = await this.#models.list().catch(() => [] as ModelInfo[]);
      const models = allowedCatalog(this.#settings.get(), backend, piModelsFor(listed, backend, this.#models.fake));
      const found = fastestModel(models.map((model) => `${model.provider}/${model.id}`), PI_FAST_MODELS)
        ?? this.#models.defaultModelReference(models);
      return found ? { backend, ref: found } : null;
    }
    if (!(await this.#copilot.ready().catch(() => false))) return null;
    const models = this.#copilot.cachedModels().map((model) => `copilot/${model.id}`);
    const found = fastestModel(models, COPILOT_FAST_MODELS) ?? this.#copilot.defaultModelReference();
    return found ? { backend, ref: found.startsWith('copilot/') ? found : `copilot/${found}` } : null;
  }

  /** The `auto` mode's classifier model: the one Settings names when this backend still offers and allows it, else the fastest. */
  async #autoApproverModel(backend: BackendId): Promise<{ backend: BackendId; ref: string; thinking: string } | null> {
    const settings = this.#settings.get();
    const { model, thinking } = backendAutoApprover(settings, backend);
    if (model && allowsModel(settings, backend, model)) {
      const offered = isPiBackend(backend)
        ? !COPILOT_ONLY && !!this.#models.find(model)
        : this.#copilot.cachedModels().some((item) => `copilot/${item.id}` === model);
      if (offered) return { backend, ref: model, thinking };
    }
    const fastest = await this.#fastestModel(backend);
    return fastest ? { ...fastest, thinking } : null;
  }

  /** Counts one outcome of the `auto` mode in Settings, where the Models tab shows them. */
  #countAuto(outcome: 'allowed' | 'blocked' | 'fellBack'): void {
    const stats = this.#settings.get().autoApproveStats ?? { allowed: 0, blocked: 0, fellBack: 0 };
    this.#settings.save({ autoApproveStats: { ...stats, [outcome]: (stats[outcome] ?? 0) + 1 } });
  }

  /**
   * The `auto` approval mode (ADR-0057): a call that would show a card goes to a model on the session's own backend.
   * It fails closed — no model, an error, a timeout or an unclear answer shows the card — and after too many blocks the
   * card takes over, since an agent that keeps being refused needs a person.
   */
  async #autoApprove(record: SessionRecord, call: AutoApproveCall): Promise<AutoDecision> {
    // A hidden hook run refuses what would ask, and a headless run nobody watches allows it: neither needs a verdict.
    if (!this.#canJudge(record)) return { verdict: 'ask' };
    if (skipsClassifier(call, this.#taintContext(record))) return { verdict: 'allow' };
    const fellBack = (reason: string): AutoDecision => {
      this.#countAuto('fellBack');
      return { verdict: 'ask', reason };
    };
    const stuck = this.#autoTally.fallBackReason(record.id);
    if (stuck) return fellBack(stuck);
    const target = await this.#autoApproverModel(record.backend ?? 'openrouter');
    if (!target) return fellBack('Auto approval has no model to use on this backend, so it is asking you.');
    const starter = record.parentId ?? record.launchedBy;
    const said = this.#timeline.list(record.id);
    const starterSaid = starter && starter !== record.id && this.#records.has(starter) ? this.#timeline.list(starter) : [];
    // A call that throws work away or names a protected file is judged every time.
    const repeatable = !heldForJudgement(call.toolName, call.input, this.#policyFor(record));
    const words = AllowedCalls.words(said, starterSaid);
    if (repeatable && this.#autoAllowed.has(record.id, call, words)) {
      this.#autoTally.allowed(record.id);
      return { verdict: 'allow' };
    }
    const prompt = classifierPrompt({
      call,
      conversation: classifierConversation(said, {
        subagent: !!record.parentId,
        stage: !!record.openspec?.stage,
        parent: starterSaid,
        parentStage: !!(starter && this.#records.get(starter)?.openspec?.stage),
      }),
      instructions: instructionFiles(record.cwd),
      cwd: record.cwd,
    });
    const allow = (): AutoDecision => {
      this.#autoTally.allowed(record.id);
      this.#countAuto('allowed');
      if (repeatable) this.#autoAllowed.add(record.id, call, words);
      return { verdict: 'allow' };
    };
    // Only an allow is final on the quick check. A block, a failure or an unclear answer gets the careful second look, so
    // a small model's false alarm does not stop the agent (ADR-0069).
    const quick = await this.#autoVerdict(record, target, AUTO_APPROVE_SYSTEM, prompt, autoApproveTimeoutMs(target.backend === 'copilot'));
    if (quick.verdict?.verdict === 'allow') return allow();
    const careful = await this.#autoVerdict(record, { ...target, thinking: secondLookEffort(target.thinking) }, AUTO_APPROVE_SECOND_LOOK, prompt, AUTO_APPROVE_SECOND_LOOK_MS);
    if (!careful.verdict) {
      return fellBack(`${careful.problem}${quick.verdict ? ` A quick check had flagged it: ${quick.verdict.reason}` : ''}`);
    }
    if (careful.verdict.verdict === 'allow') return allow();
    this.#autoTally.blocked(record.id);
    this.#countAuto('blocked');
    this.#appendNote(record.id, `Auto approval blocked ${oneLine(call.title, 160)}: ${careful.verdict.reason}`);
    return { verdict: 'block', reason: blockedReason(careful.verdict) };
  }

  /** Whether an `ask` in this session gets a real answer: from the classifier, or from a person on a card. */
  #canJudge(record: SessionRecord): boolean {
    return !record.hookRun && !(this.#headless && !this.#headless.hasTurn(record.id));
  }

  /** One check of a call, with its own time limit: the verdict, or why there is none (said on the card). */
  async #autoVerdict(
    record: SessionRecord,
    target: { backend: BackendId; ref: string; thinking: string },
    system: string,
    prompt: string,
    timeoutMs: number,
  ): Promise<{ verdict: AutoVerdict | null; problem: string }> {
    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('timed out'));
      }, timeoutMs);
    });
    try {
      const answer = await Promise.race([this.#runAutoApprover(record, target, system, prompt, controller.signal), timedOut]);
      if (answer.costUsd > 0) {
        record.costUsd = Number((record.costUsd + answer.costUsd).toFixed(6));
        this.#save();
        this.#publishSummary(record);
      }
      return { verdict: parseVerdict(answer.text), problem: 'Auto approval gave no clear answer, so it is asking you.' };
    } catch (error) {
      return {
        verdict: null,
        problem: controller.signal.aborted
          ? 'Auto approval took too long, so it is asking you.'
          : `Auto approval failed (${oneLine(error instanceof Error ? error.message : String(error), 160)}), so it is asking you.`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /** One classifier call: a plain model call on PI, a hidden read-only session on Copilot (removed when it is done). */
  async #runAutoApprover(
    record: SessionRecord,
    target: { backend: BackendId; ref: string; thinking: string },
    system: string,
    prompt: string,
    signal: AbortSignal,
  ): Promise<{ text: string; costUsd: number }> {
    if (isPiBackend(target.backend)) {
      const answer = await this.#models.completeText(this.#models.find(target.ref), { system, prompt, signal, reasoning: target.thinking });
      if (answer.costUsd > 0) this.#recordDailySpend({ usd: answer.costUsd }, target.backend);
      this.#costs.own('auto-approval', record, { backend: target.backend, model: target.ref, usage: answer.usage, ms: answer.ms, system, prompt });
      return answer;
    }
    const scope = this.#scopes.get(record.scopeId) ?? null;
    if (!scope) throw new Error('the session has no workspace');
    const child = await this.create({
      scope,
      title: 'Auto approval',
      kind: 'temporary',
      cwd: record.cwd,
      presetId: 'read-only',
      model: target.ref,
      thinking: clampThinking(target.thinking, this.#copilot.cachedModels().find((model) => `copilot/${model.id}` === target.ref)),
      backend: target.backend,
      prompt: `${system}\n\n${prompt}`,
      approvals: 'safe',
      wait: true,
      from: 'hook',
      remember: false,
      hookRun: { hookId: 'auto-approve', hookName: 'Auto approval', sessionId: record.id },
    });
    const onAbort = () => void this.abort(child.record.id);
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      await child.settled;
      const text = this.#live.get(child.record.id)?.lastText ?? lastAssistantText(this.#timeline.list(child.record.id)) ?? '';
      return { text, costUsd: child.record.costUsd };
    } finally {
      signal.removeEventListener('abort', onAbort);
      void this.#closeLive(child.record.id).then(() => this.remove(child.record.id)).catch(() => undefined);
    }
  }

  /** Closes a live session's process (a hidden hook run that is done). */
  async #closeLive(sessionId: string): Promise<void> {
    const live = this.#live.get(sessionId);
    if (!live) return;
    this.#live.delete(sessionId);
    try {
      live.unsubscribe();
      if (live.copilot) await live.copilot.close();
      else live.session?.dispose();
    } catch {
      // a run that cannot be closed cleanly is dropped anyway
    }
  }

  /** Delete hidden hook runs the run log no longer keeps. */
  async hookReviewFindings(input: { title: string; findings: Array<{ id: string; severity: string; file: string; line?: number | null; problem: string }>; sessionId: string | null }): Promise<string[]> {
    const record = input.sessionId ? this.#records.get(input.sessionId) : null;
    if (!record || !this.#hooks?.any('review-finding', record.scopeId)) return [];
    const text = input.findings.map((finding) => `- [${finding.id}] ${finding.severity} ${finding.file}${finding.line ? `:${finding.line}` : ''}: ${finding.problem}`).join('\n');
    const result = await this.#fireHooks(record, { trigger: 'review-finding', findings: text, review: input.title, text });
    return result.drop;
  }

  /** Deletes hidden hook runs the run log no longer keeps. */
  pruneHookRuns(keep: Set<string>): void {
    for (const record of [...this.#records.values()]) {
      if (record.hookRun && !keep.has(record.id) && !this.#live.get(record.id)?.running && !leadRole(record)) void this.remove(record.id);
    }
  }

  #contributedTools(record: SessionRecord): ToolHostExtensions {
    if (!this.#toolHostContributors.length) return {};
    return collectToolHostExtensions(this.#toolHostContributors, {
      record, scope: this.#scopes.get(record.scopeId),
      saveStatus: (report) => {
        const live = this.#live.get(record.id);
        if (live) (live.statusReports ??= new Map()).set(report.change, report);
      },
    });
  }

  // ---------- queries ----------

  records(): SessionRecord[] {
    // A hook's hidden run is not a session the user or a lead works with: only its hook row opens it.
    return [...this.#records.values()].filter((record) => !record.hookRun && !record.sideOf);
  }

  record(id: string): SessionRecord | null {
    return this.#records.get(id) ?? null;
  }

  /** Tool names currently declared to a live session; used by tests and diagnostics. */
  toolNames(id: string): string[] {
    return this.#live.get(id)?.session?.getActiveToolNames() ?? [];
  }

  preset(id: string | null | undefined, cwd = '', scopeId?: string | null): Preset {
    return getAgent(id, cwd, scopeId);
  }

  /** The preset a session runs with: its own, or for a side chat that one without the tools that change anything. */
  #presetFor(record: SessionRecord): Preset {
    const preset = this.preset(record.presetId, record.cwd, record.scopeId);
    return record.sideOf ? sideChatPreset(preset) : preset;
  }

  presets(cwd = '', scopeId?: string | null): Preset[] {
    return listAgents(cwd, scopeId);
  }

  /** What a session cannot do (its preset's tool list), for the leads that hand it work. */
  #limitsOf(record: SessionRecord): string[] {
    return presetLimits(this.#presetFor(record));
  }

  /** Re-reads the CLI's usage log (cached by file size and time) so a figure is never older than the log. */
  #refreshCredits(record: SessionRecord): void {
    this.#costs.copilot(record);
    if (record.backend !== 'copilot' || !record.copilotSessionId) return;
    const credits = readSessionCredits(record.copilotSessionId);
    if (credits == null) return;
    const seen = this.#dailyCreditsSeen.get(record.copilotSessionId);
    if (seen != null && credits > seen && this.#recordDailySpend({ usd: 0, credits: credits - seen }, 'copilot')) {
      this.#dailyCreditsSeen.set(record.copilotSessionId, credits);
    }
    record.credits = Math.round(((record.copilotCreditsBefore ?? 0) + credits) * 1000) / 1000;
  }

  #watchDailyCredits(record: SessionRecord): void {
    if (record.copilotSessionId && !this.#dailyCreditsSeen.has(record.copilotSessionId)) {
      const previous = Math.max(0, (record.credits ?? 0) - (record.copilotCreditsBefore ?? 0));
      this.#dailyCreditsSeen.set(record.copilotSessionId, readSessionCredits(record.copilotSessionId) ?? previous);
    }
  }

  /**
   * The settings one request runs with right now: the record (what is in force, not what waits), with the preset's
   * name so the thread can name it instead of showing an id.
   */
  #requestSettings(record: SessionRecord): RequestSettings {
    return {
      model: record.model ?? null,
      thinking: record.thinking ?? null,
      contextLimit: record.contextLimit ?? null,
      contextTier: record.contextTier ?? null,
      mode: parseSessionMode(record.mode) ?? DEFAULT_SESSION_MODE,
      presetId: record.presetId ?? null,
      presetName: this.preset(record.presetId, record.cwd, record.scopeId).name,
      skills: [...record.skills],
      approvals: record.approvals ?? null,
    };
  }

  /**
   * The settings a reply records, as its own copy: `live.settings` follows the turn (a mid-turn effort or model pick
   * reaches the next request), so handing it out by reference would rewrite the settings of replies already written.
   */
  #requestSnapshot(live: LiveSession, record: SessionRecord): RequestSettings {
    const settings = live.settings ?? this.#requestSettings(record);
    return { ...settings, skills: [...(settings.skills ?? [])] };
  }

  /** What a session waits for from the user, in words an agent can pass on: open approvals first, then open questions. */
  openAsks(sessionId: string): string[] {
    const record = this.#records.get(sessionId);
    if (!record) return [];
    const meta = this.#live.get(sessionId)?.meta ?? this.#meta(record);
    return [
      ...meta.approvals.filter((approval) => !approval.decision).map((approval) => {
        const args = (approval.args ?? {}) as Record<string, unknown>;
        const about = typeof args.command === 'string' ? args.command : callPaths(args)[0] ?? approval.title;
        return `approval to use ${approval.toolName}: ${oneLine(about, 160)}`;
      }),
      ...meta.questions.filter((question) => !question.answeredAt && !question.dismissedAt && !question.askedOf)
        .map((question) => `an answer: ${oneLine(question.question, 200)}`),
      ...meta.secrets.filter((request) => !request.answeredAt && !request.dismissedAt).map(() => 'a secret typed into its card'),
    ];
  }

  /** `subagentsRunning` is passed in when a whole list is built (see `summaries`); one summary counts it itself. */
  summary(record: SessionRecord, runningSubagents?: number): SessionSummary {
    this.#refreshCredits(record);
    const live = this.#live.get(record.id);
    const meta = live?.meta ?? this.#meta(record);
    const pendingQuestions = meta.questions.filter((question) => !question.answeredAt && !question.dismissedAt).length;
    const pendingSecrets = meta.secrets.filter((request) => !request.answeredAt && !request.dismissedAt).length;
    const pendingApprovals = meta.approvals.filter((approval) => !approval.decision).length;
    // A question the user is not asked: it went to the session that started this one, which answers it.
    const openQuestion = meta.questions.find((question) => !question.answeredAt && !question.dismissedAt);
    const questionFor = pendingApprovals === 0 ? (openQuestion?.askedOf ?? null) : null;
    const subagentsRunning = runningSubagents
      ?? this.records().filter((child) => child.parentId === record.id && (this.#live.get(child.id)?.running ?? false)).length;
    const progress = planProgress(meta.plan);
    return {
      id: record.id,
      scopeId: record.scopeId,
      title: sessionLabel(record),
      kind: canonicalSessionValue(record.kind) as SessionKind,
      state: live?.running ? 'running' : record.state,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      archivedAt: record.archivedAt ?? null,
      // The folder's own HEAD, not the branch recorded when the session started: the agent or the user can switch it.
      branch: headBranchSync(record.cwd) ?? record.branch ?? null,
      worktree: record.worktree ?? null,
      cwd: record.cwd,
      backend: record.backend ?? 'openrouter',
      model: record.model ?? null,
      ...(record.pendingModel ? { pendingModel: record.pendingModel } : {}),
      ...(record.stoppedBy ? { stoppedBy: record.stoppedBy } : {}),
      ...(record.pendingConfig?.length
        ? { pendingConfig: [...new Set(record.pendingConfig.map((change) => change.field as PendingConfigField))], pendingSince: record.pendingSince ?? record.updatedAt }
        : {}),
      thinking: record.thinking,
      contextLimit: record.contextLimit ?? null,
      contextTier: record.contextTier ?? null,
      contextOptions: record.contextOptions ?? [],
      mode: parseSessionMode(record.mode) ?? DEFAULT_SESSION_MODE,
      presetId: canonicalSessionValue(record.presetId),
      presetName: this.preset(record.presetId, record.cwd, record.scopeId).name,
      skills: record.skills,
      skillsUsed: record.skillUses?.length ? [...new Set(record.skillUses.map((use) => use.name))] : undefined,
      cliUsed: record.cliUses?.length ? [...new Set(record.cliUses.map((use) => use.name))] : undefined,
      mcpUsed: record.mcpUses?.length ? [...new Set(record.mcpUses.map((use) => use.name))] : undefined,
      emoji: record.emoji,
      costUsd: record.costUsd,
      tokens: record.tokens,
      ...(record.credits == null ? {} : { credits: record.credits }),
      ...(record.approvals ? { approvals: record.approvals } : {}),
      smartCompact: record.smartCompact !== false,
      ...(record.taintedBy?.length ? { taintedBy: record.taintedBy } : {}),
      parentId: record.parentId ?? null,
      ...(record.hookRun?.sessionId ? { hookOf: record.hookRun.sessionId } : {}),
      ...(record.hookRun ? { hookRun: true as const } : {}),
      ...(record.sideOf ? { sideOf: record.sideOf } : {}),
      launchedBy: record.launchedBy ?? null,
      continuedFrom: record.continuedFrom ?? null,
      ...(record.sharedId ? { sharedId: record.sharedId } : {}),
      reviewId: record.reviewId ?? null,
      ...(record.groupId ? { groupId: record.groupId } : {}),
      ...(record.openspec ? { openspec: currentStage(record.openspec)! } : {}),
      ...(record.archivedWhy ? { archivedWhy: record.archivedWhy } : {}),
      ...(record.lastTurnEndedAt ? { lastTurnEndedAt: record.lastTurnEndedAt } : {}),
      ...(record.messagedBy ? { messagedBy: record.messagedBy, messagedAt: record.messagedAt ?? null } : {}),
      ...(record.lastResult ? { lastResult: record.lastResult } : {}),
      ...(record.requestAt ? { requestAt: record.requestAt } : {}),
      ...(record.mcp?.length ? { mcp: record.mcp } : {}),
      hasQuestions: pendingQuestions + pendingSecrets + pendingApprovals > 0,
      ...(pendingApprovals > 0 ? { awaitsApproval: true } : {}),
      ...(questionFor ? { questionFor } : {}),
      ...this.#contactField(record),
      ...this.#waitingField(record),
      ...this.#recoveryField(record),
      temporary: record.temporary === true,
      subagentsRunning,
      queued: meta.queue.length,
      goalStatus: meta.plan.goal?.status ?? null,
      todosDone: progress.done,
      todosTotal: progress.total,
    };
  }

  /**
   * Whether `record` is in active communication with the lead (Workspace Master or Change Master) that started or messaged
   * it, and why: the lead blocks on it (wait_for_session), it has a question open for the lead, it sent the lead a
   * message the lead has not read yet (still queued), the lead's message to it is still queued, or the lead asked to
   * hear its next turn (message_session / notify_me) and that has not happened. Null when none of these remain.
   */
  #contactOf(record: SessionRecord): SessionContact | null {
    const leads = [record.launchedBy, record.messagedBy, ...(record.watchedBy ?? [])]
      .filter((id, index, all): id is string => !!id && id !== record.id && all.indexOf(id) === index)
      .map((id) => this.#records.get(id))
      .filter((lead): lead is SessionRecord => !!lead && lead.kind === 'workspace-master' && !lead.archivedAt);
    if (!leads.length || record.archivedAt) return null;
    const inbox = (owner: SessionRecord) => this.#meta(owner).inbox;
    const meta = this.#live.get(record.id)?.meta ?? this.#meta(record);
    for (const lead of leads) {
      if (this.#recovering.get(record.id) === lead.id) return { with: lead.id, reason: 'retrying' };
      if ((record.state === 'error' || record.state === 'interrupted') && this.#failureLead.get(record.id) === lead.id) {
        return { with: lead.id, reason: 'failed' };
      }
      if (this.#waits.of(lead.id) === record.id) return { with: lead.id, reason: 'waiting' };
      if (meta.questions.some((question) => !question.answeredAt && !question.dismissedAt && question.askedOf?.sessionId === lead.id)) {
        return { with: lead.id, reason: 'question' };
      }
      if (inbox(lead).some((item) => item.sender?.sessionId === record.id)) return { with: lead.id, reason: 'unread' };
      if (meta.inbox.some((item) => item.sender?.sessionId === lead.id)) return { with: lead.id, reason: 'unread' };
      if (this.#reports.isAsked(record.id, lead.id)) return { with: lead.id, reason: 'waiting' };
    }
    return null;
  }

  /** Whether the engine is retrying this session after a temporary error, or a lead was told of its failure or is recovering it. */
  #recoveryField(record: SessionRecord): { recovery?: SessionRecovery } {
    const live = this.#live.get(record.id);
    const limits = this.#resilience();
    if (live?.transientTimer) return { recovery: { phase: 'retrying', attempt: live.transientAttempts ?? 1, max: limits.transientRetries } };
    const recovering = this.#recovering.get(record.id);
    if (recovering) return { recovery: { phase: 'recovering', lead: recovering, recoveries: record.recoveries ?? 0, cap: limits.leadRecoveries } };
    const notified = this.#failureLead.get(record.id);
    if (notified && (record.state === 'error' || record.state === 'interrupted')) {
      return { recovery: { phase: 'notified', lead: notified, recoveries: record.recoveries ?? 0, cap: limits.leadRecoveries } };
    }
    return {};
  }

  #contactField(record: SessionRecord): { contact?: SessionContact } {
    const contact = this.#contactOf(record);
    return contact ? { contact } : {};
  }

  /** What the session's turn is held by right now (wait_for_session), so the app can say it instead of "Working…". */
  #waitingField(record: SessionRecord): { waiting?: SessionWait } {
    const waiting = this.#waiting.get(record.id);
    return waiting ? { waiting } : {};
  }

  /** Republishes the summary of every session whose contact with its lead started or ended since the last look. */
  #refreshContacts(): void {
    for (const record of this.#records.values()) {
      if (!record.launchedBy && !record.messagedBy && !this.#contactSeen.has(record.id)) continue;
      const contact = this.#contactOf(record);
      const key = contact ? `${contact.with}:${contact.reason}` : '';
      if ((this.#contactSeen.get(record.id) ?? '') === key) continue;
      if (key) this.#contactSeen.set(record.id, key);
      else this.#contactSeen.delete(record.id);
      this.#publishSummary(record);
    }
  }

  summaries(scopeId?: string): SessionSummary[] {
    const list = this.records().filter((record) => !scopeId || record.scopeId === scopeId);
    // The running sub-agents of each parent, counted once for the whole list: `summary()` used to walk every record
    // for each session, and the list is rebuilt on every state read and every turn boundary.
    const running = new Map<string, number>();
    for (const record of this.#records.values()) {
      const parent = record.parentId;
      if (!parent || !(this.#live.get(record.id)?.running ?? false)) continue;
      running.set(parent, (running.get(parent) ?? 0) + 1);
    }
    return list.map((record) => this.summary(record, running.get(record.id) ?? 0));
  }

  /**
   * A session's skill history, with where each skill lives now. It holds both
   * kinds of use: a skill picked for the session (in every turn's prompt) and a
   * skill file the agent opened itself.
   */
  skills(sessionId: string): SessionSkills {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    const uses = record.skillUses ?? [];
    const names = [...new Set(uses.map((use) => use.name))];
    let available: SkillInfo[] = [];
    try {
      available = listSkills(record.cwd, record.scopeId);
    } catch {
      // A folder that is gone still keeps its history; the skills just have no home.
    }
    const found = new Map(available.map((skill) => [skill.name, skill]));
    return { uses, skills: names.map((name) => found.get(name)).filter((skill): skill is SkillInfo => !!skill) };
  }

  /** Everything the session used besides its own tools: skills, CLI tools and MCP servers, each with when and how often. */
  usage(sessionId: string): SessionUsage {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    return { skills: record.skillUses ?? [], cli: record.cliUses ?? [], mcp: record.mcpUses ?? [] };
  }

  chat(sessionId: string): ChatPayload {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    this.#refreshCredits(record);
    const live = this.#live.get(sessionId);
    const meta = live?.meta ?? this.#meta(record);
    const metrics: SessionMetrics = {
      contextTokens: record.contextTokens ?? 0,
      contextWindow: record.contextWindow ?? null,
      inputTokens: record.inputTokens ?? 0,
      outputTokens: record.outputTokens ?? 0,
      cacheReadTokens: record.cacheReadTokens ?? 0,
      cacheWriteTokens: record.cacheWriteTokens ?? 0,
      compactions: record.compactions ?? 0,
      costUsd: record.costUsd,
      ...(record.credits == null ? {} : { credits: record.credits }),
      model: record.model ?? null,
      thinking: record.thinking,
    };
    const items = this.#timeline.list(sessionId);
    const lastUser = [...items].reverse().find((item) => item.kind === 'user' && (item.text !== '' || !!item.quotes?.length));
    return {
      items,
      metrics,
      questions: meta.questions,
      secrets: meta.secrets,
      approvals: meta.approvals.filter((approval) => !approval.decision),
      subagents: meta.subagents,
      background: meta.background,
      queue: meta.queue,
      steering: live?.steering ?? [],
      plan: meta.plan,
      lastPrompt: lastUser?.kind === 'user' ? lastUser.text : null,
      capabilities: this.#capabilities(record),
    };
  }

  // ---------- create / open ----------

  async create(input: {
    scope: Scope;
    title?: string;
    kind?: SessionKind;
    /** A caller-chosen id (a UUID): the page creates the draft's id so its rail row can adopt the session at once. */
    id?: string;
    prompt?: string;
    presetId?: string | null;
    model?: string | null;
    thinking?: string | null;
    contextLimit?: number | null;
    contextTier?: ContextTier | null;
    /** The context size is a wish from Settings: a token cap the model cannot take is dropped, not refused. */
    softContext?: boolean;
    mode?: string | null;
    skills?: string[];
    /** Override the default backend for this session (tests, Workspace Master tools). */
    backend?: BackendId;
    attachments?: AttachmentRef[];
    worktree?: boolean;
    cwd?: string;
    quotes?: SentQuote[];
    /** Who wrote the first prompt, when another session started this one. */
    from?: MessageOrigin;
    sender?: MessageSender;
    parentId?: string | null;
    launchedBy?: string | null;
    /** A foreground sub-agent: its parent waits for it inside the task call, so it cannot answer a question. */
    parentWaits?: boolean;
    reviewId?: string | null;
    groupId?: string | null;
    openspec?: OpenSpecSessionTag | null;
    /**
     * On-request MCP servers (`McpServerConfig.onRequest`) this session connects, by
     * name; defaults to the preset's `mcp`. Other sessions never get them.
     */
    mcp?: string[] | null;
    /** This session's own tool-approval mode; unset means the global setting decides. */
    approvals?: ApprovalMode | null;
    /** Tools already allowed for the session that started this one (a sub-agent inherits them). */
    allowedTools?: string[];
    depth?: number;
    wait?: boolean;
    /** A hidden run of an agentic hook (see `#runHookModel`). */
    hookRun?: SessionRecord['hookRun'];
    /** The costs this session was started to review. */
    costReview?: CostReview | null;
    /** An imported session keeps its own model picks instead of making them the last used on this backend. */
    remember?: boolean;
    /** A side chat (ADR-0058): the session it is asked beside. */
    sideOf?: string;
  }): Promise<{ record: SessionRecord; summary: SessionSummary; settled?: Promise<void> }> {
    const startedAt = performance.now();
    const id = input.id ?? uuid();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw fail('That session id is not a UUID.', 400);
    if (this.#records.has(id)) throw fail('A session with that id already exists.', 409);
    const backend: BackendId = input.backend ?? this.#settings.get().backend ?? 'openrouter';
    if (this.#headless && backend === 'copilot') throw fail('Copilot CLI is available in desktop mode only.', 409);
    if (isPiBackend(backend) && COPILOT_ONLY) throw fail(PI_UNAVAILABLE, 409);
    if (backend === 'copilot') {
      if (!(await this.#copilot.ready())) {
        const status = this.#copilot.cachedStatus();
        throw fail(status?.error ?? 'GitHub Copilot CLI is not ready. Install and sign in to it, then check Settings.', 409);
      }
    } else {
      // A key that cannot be a key for this provider is refused here, before the turn ever reaches the provider: the
      // same sentence Settings shows, instead of a 401 in the middle of the session (see config.ts).
      this.#assertKeyUsable(backend);
      // The PI runtime loads lazily after boot: wait for it instead of failing a
      // session the user starts in the first seconds after the window appears.
      if (!this.#models.runtime) await this.#models.whenReady();
      if (!this.#models.runtime) throw fail(`The model runtime is not ready. Check the ${BACKEND_NAMES[backend]} key in Settings.`, 409);
    }
    const scope = input.scope;
    const kind: SessionKind = canonicalSessionValue(input.kind ?? 'work') as SessionKind;
    let cwd = input.cwd ?? null;
    let branch: string | null = null;
    let worktree: string | null = null;
    if (!cwd) {
      try {
        if (input.worktree) {
          const prepared = await this.#scopes.ensureWorktree(scope, sessionLabel(input));
          cwd = prepared.cwd;
          branch = prepared.branch;
          worktree = prepared.worktree;
        } else {
          cwd = await this.#scopes.ensureCwd(scope);
          const status = await repoStatus(cwd).catch(() => null);
          branch = status?.branch ?? null;
        }
      } catch (error) {
        throw fail(error instanceof Error ? error.message : String(error), 409);
      }
    } else if (input.openspec) {
      // A change's own checkout: its branch is the change's, not the one of the workspace's folder.
      branch = (await repoStatus(cwd).catch(() => null))?.branch ?? null;
    }

    // The persona is the Default one unless the caller names another; an old saved "default persona" is no longer read.
    const preset = this.preset(input.presetId, cwd, scope.id);
    if (process.env.HOWLNESS_DEBUG) console.error(`[session] cwd ready: ${cwd} (${(performance.now() - startedAt).toFixed(0)}ms)`);
    const settingsNow = this.#settings.get();
    // The Settings picks of the session's own backend: another backend's entry never applies here, and a legacy
    // global pick only when its model belongs to this backend (the helper holds that rule).
    const ownDefaults = backendDefaults(settingsNow, backend);
    // A model saved by an earlier action on another backend (a review configuration, a stage plan, a previous session)
    // is stale here: this session starts on its own backend's model instead of failing or pulling in the other runtime.
    const pickedModel = input.model && modelBelongsTo(input.model, backend) ? input.model : null;
    const wanted = pickedModel ?? ownDefaults.model ?? settingsNow.lastUsed?.[backend]?.model ?? preset.model ?? null;
    // Never the model the user excluded (Settings > Models), whichever way it arrived: a pick, the Settings
    // default, the one last used on this backend or a stage's own. Coercing to the first allowed model keeps the work
    // moving where a hard error would only block it, and the log says what was dropped.
    const offered = await this.#catalogueOf(backend);
    const startPick = pickAllowedModel({
      settings: settingsNow,
      backend,
      catalog: offered.map((entry) => `${entry.provider}/${entry.id}`),
      wanted,
      fallback: backend === 'copilot' ? this.#copilot.defaultModelReference() : this.#models.defaultModelReference(offered),
    });
    const modelRef = startPick.ref;
    if (startPick.coercedFrom) console.warn(`[session] ${coercionNote(backend, startPick)}`);
    const model = backend === 'copilot'
      ? this.#copilot.findModel(modelRef)
      : this.#models.find(modelRef);
    if (!model) {
      // Only a catalogue that loaded can say a model is missing: an empty one means the backend is not set up yet.
      const narrowed = offered.length > 0 && allowedModels(settingsNow, backend).length > 0;
      const name = BACKEND_NAMES[backend];
      throw fail(
        backend === 'copilot'
          ? (narrowed
            ? 'None of the models allowed for Copilot is installed. Check Settings → Models.'
            : 'No Copilot model is available. Check the Copilot CLI sign-in in Settings.')
          : (narrowed
            ? `None of the models allowed for ${name} is in the catalogue. Check Settings → Models.`
            : `No model is available. Add ${backend === 'openrouter' ? 'an OpenRouter' : 'a DeepSeek'} key in Settings.`),
        409,
      );
    }
    const resolved = model as { provider?: string; id?: string; contextWindow?: number };
    const modelId = `${resolved.provider ?? (backend === 'copilot' ? 'copilot' : '')}/${resolved.id ?? ''}`;
    const fallbackThinking = modelId === 'copilot/fusion' ? 'high' : 'medium';
    const thinkingRaw = input.thinking ?? settingsNow.lastUsed?.[backend]?.thinking ?? ownDefaults.thinking ?? preset.thinking ?? fallbackThinking;
    const thinking = modelThinking(modelId, THINKING.has(thinkingRaw) ? thinkingRaw : fallbackThinking);
    // Nothing picked for the context size: the Settings choice, else the one last used on this backend, like the model and effort.
    const remembered = settingsNow.lastUsed?.[backend];
    const preferred = contextOfSetting(ownDefaults.context, backend);
    const contextLimit = input.contextLimit === undefined
      ? (backend === 'copilot' ? null : usableContextLimit(resolved, preferred.contextLimit !== undefined ? preferred.contextLimit : remembered?.contextLimit))
      : input.softContext ? usableContextLimit(resolved, input.contextLimit) : input.contextLimit;
    const contextTier = input.contextTier === undefined
      ? (backend === 'copilot' ? preferred.contextTier ?? remembered?.contextTier ?? null : null)
      : input.contextTier;
    if (contextTier != null && contextTier !== 'default' && contextTier !== 'long_context') {
      throw fail('Unknown context tier.', 400);
    }
    if (backend === 'copilot' && contextLimit != null) throw fail('Copilot uses context tiers, not token limits.', 400);
    if (backend !== 'copilot' && contextTier != null) throw fail('PI uses token limits, not context tiers.', 400);
    let cappedModel: unknown = model;
    try {
      cappedModel = withContextLimit(model, contextLimit);
    } catch (error) {
      throw fail(messageOf(error), 400);
    }
    const mcp = cleanMcpRequest(input.mcp ?? preset.mcp ?? []);

    const record: SessionRecord = {
      id,
      scopeId: scope.id,
      ...(!input.openspec?.stage ? { title: cleanTitle(input.title ?? '').slice(0, 120) || 'Session' } : {}),
      kind,
      state: 'idle',
      emoji: leadRole({ kind, openspec: input.openspec }) ? undefined : defaultEmoji(kind, preset.id),
      cwd,
      backend,
      copilotSessionId: null,
      copilotGreeted: false,
      branch,
      worktree,
      presetId: preset.id,
      model: modelId,
      thinking,
      contextLimit: contextLimit ?? null,
      contextTier: contextTier ?? null,
      mode: parseSessionMode(input.mode) ?? DEFAULT_SESSION_MODE,
      skills: input.skills ?? preset.skills ?? [],
      parentId: input.parentId ?? null,
      launchedBy: input.launchedBy ?? null,
      ...(input.parentWaits === true ? { parentWaits: true } : {}),
      reviewId: input.reviewId ?? null,
      ...(input.groupId ? { groupId: input.groupId } : {}),
      ...(input.openspec
        ? { openspec: { change: input.openspec.change, stage: input.openspec.stage ?? null, ...(input.openspec.stage && cleanStageSubject(input.openspec.subject) ? { subject: cleanStageSubject(input.openspec.subject) } : {}), ...(input.openspec.stage && Array.isArray(input.openspec.checks) && input.openspec.checks.length ? { checks: input.openspec.checks.filter((name) => typeof name === 'string' && name.trim()).map((name) => name.trim()).slice(0, 12) } : {}) } }
        : {}),
      mcp: mcp.length ? mcp : null,
      approvals: input.approvals ?? null,
      depth: input.depth ?? 0,
      temporary: kind === 'temporary',
      createdAt: nowIso(),
      updatedAt: nowIso(),
      costUsd: 0,
      tokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      contextWindow: (cappedModel as { contextWindow?: number }).contextWindow ?? null,
      contextTokens: 0,
      compactions: 0,
      ...(input.hookRun ? { hookRun: input.hookRun } : {}),
      ...(input.costReview ? { costReview: input.costReview } : {}),
      ...(input.sideOf ? { sideOf: input.sideOf } : {}),
    };
    this.#records.set(record.id, record);
    if (!input.parentId && !input.sideOf && input.remember !== false) this.#remember(record);
    // A session created with skills (from its preset, or a Workspace Master) starts its history with them.
    this.#logSkills(record, record.skills, 'picked');
    this.#save();
    this.#saveMeta(record, { questions: [], secrets: [], approvals: [], subagents: [], background: [], queue: [], inbox: [], plan: emptyPlan(), artifacts: [], turns: [], attachmentNumbers: {} });

    let live: LiveSession;
    try {
      live = await this.#open(record, this.#presetFor(record), model);
    } catch (error) {
      this.#records.delete(record.id);
      this.#save();
      throw error;
    }
    this.#live.set(record.id, live);
    if (input.allowedTools?.length) for (const tool of input.allowedTools) live.sessionAllowed.add(tool);
    if (process.env.HOWLNESS_DEBUG) console.error(`[session] pi session open (${(performance.now() - startedAt).toFixed(0)}ms)`);
    this.#publishSummary(record);
    if (!record.sideOf) this.#headless?.sessionStarted(record.parentId ?? record.launchedBy, record.id, sessionLabel(record));
    if (worktree) this.#fireHooksLater(record, { trigger: 'git-worktree-created', text: branch ?? '' });

    let settled: Promise<void> | undefined;
    // Quotes with notes are a first message on their own, even with no prompt text.
    if (input.prompt || input.quotes?.length) {
      const prompt = input.prompt ?? '';
      if (record.openspec && this.#hooks?.any('openspec-before-step', record.scopeId)) {
        const step = record.openspec.stage ?? '';
        const before = await this.#fireHooks(record, { trigger: 'openspec-before-step', step, change: record.openspec.change, prompt, text: prompt });
        if (before.deny) {
          this.#timeline.append(record.id, { kind: 'error', id: timelineItemId('err'), at: nowIso(), text: `Not started: ${before.deny.reason}` });
          throw fail(`An agentic hook refused this OpenSpec step: ${before.deny.reason}`, 409);
        }
        this.#hookNotes(live, before.context);
      }
      const numbered = this.numberAttachments(record.id, input.attachments ?? [], prompt);
      // A prompt another session wrote (a Change Master starting a stage, say) is marked as that session's message even when
      // the caller did not say so, so the chat folds it like every other message between sessions.
      const launcher = !input.from && input.launchedBy ? this.#records.get(input.launchedBy) : undefined;
      const from = input.from ?? (launcher ? messageOriginOf(launcher) : undefined);
      const sender = input.sender ?? (launcher ? this.#senderOf(launcher) : undefined);
      const started = await this.#startRun(live, numbered.text, numbered.attachments, from, input.quotes, undefined, sender);
      settled = started.settled;
      if (!input.wait) settled.catch((error) => this.#failRun(live, error));
    }
    return { record, summary: this.summary(record), settled };
  }

  /** The workspace's Workspace Master that is not archived (the oldest, if an old workspace has several), or null. */
  workspaceMasterOf(scopeId: string): SessionSummary | null {
    const found = this.records()
      .filter((record) => record.scopeId === scopeId && !record.archivedAt && leadRole(record) === 'workspace-master')
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))[0];
    return found ? this.summary(found) : null;
  }

  /**
   * The workspace's Workspace Master: the existing one, or a new idle session on the
   * `Workspace Master` preset. The app creates it when the user or another lead first
   * needs it, so a workspace never has two. The app's own folder (sessions that
   * belong to no repo or folder) is no workspace and has none, ever.
   */
  ensureWorkspaceMaster(
    scope: Scope,
    choices: Pick<Parameters<SessionHost['create']>[0], 'model' | 'thinking' | 'mode' | 'approvals' | 'contextLimit' | 'contextTier'> = {},
  ): Promise<{ session: SessionSummary; created: boolean }> {
    if (scope.internal) return Promise.reject(fail(NO_WORKSPACE_MASTER, 409));
    return this.#leads.ensure(
      `workspace-master:${scope.id}`,
      () => this.workspaceMasterOf(scope.id),
      async () => (await this.create({ scope, title: 'Workspace Master', kind: 'workspace-master', presetId: 'workspace-master', ...choices })).summary,
    );
  }

  /** The Copilot app sessions that already have a howlness copy. */
  importedAppSessionIds(): Set<string> {
    const ids = new Set<string>();
    for (const record of this.#records.values()) if (record.importedFrom) ids.add(record.importedFrom);
    return ids;
  }

  /**
   * Add a Copilot desktop app session as a session of its own: the history shows in the chat, and the CLI
   * resumes a copy of the original's state, so the two never share a log. Nothing is opened yet.
   */
  importAppSession(input: {
    scope: Scope;
    sourceId: string;
    data: AppSessionData;
    /** The id the CLI's copy of the state was written under, when the copy worked. */
    copilotSessionId: string | null;
  }): SessionSummary {
    const { scope, data } = input;
    const settings = this.#settings.get();
    const preset = this.preset(null, scope.path, scope.id);
    const thinkingRaw = backendDefaults(settings, 'copilot').thinking ?? preset.thinking ?? 'medium';
    const createdAt = data.createdAt ?? nowIso();
    const record: SessionRecord = {
      id: uuid(),
      scopeId: scope.id,
      title: cleanTitle(data.title).slice(0, 120) || 'Imported session',
      kind: 'work',
      state: 'idle',
      emoji: defaultEmoji('work', preset.id),
      cwd: scope.path,
      backend: 'copilot',
      copilotSessionId: input.copilotSessionId,
      copilotGreeted: true,
      importedFrom: input.sourceId,
      branch: null,
      worktree: null,
      presetId: preset.id,
      model: data.model ? `copilot/${data.model}` : null,
      thinking: THINKING.has(thinkingRaw) ? thinkingRaw : 'medium',
      contextLimit: null,
      contextTier: null,
      mode: DEFAULT_SESSION_MODE,
      skills: [],
      parentId: null,
      launchedBy: null,
      reviewId: null,
      mcp: null,
      approvals: null,
      depth: 0,
      temporary: false,
      createdAt,
      updatedAt: data.updatedAt ?? createdAt,
      costUsd: 0,
      tokens: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      contextWindow: null,
      contextTokens: 0,
      compactions: 0,
    };
    const lastAssistant = [...data.items].reverse().find((item) => item.kind === 'assistant');
    if (lastAssistant?.kind === 'assistant') record.lastResult = lastAssistant.text.replace(/\s+/g, ' ').trim().slice(0, 200) || null;
    this.#records.set(record.id, record);
    this.#timeline.seed(record.id, data.items);
    this.#saveMeta(record, { questions: [], secrets: [], approvals: [], subagents: [], background: [], queue: [], inbox: [], plan: emptyPlan(), artifacts: [], turns: [], attachmentNumbers: {} });
    this.#save();
    this.#publishSummary(record);
    return this.summary(record);
  }

  /**
   * A portable copy of a session's visible history (GET /api/sessions/:id/export): what the chat shows, the plan and
   * the settings the next turn runs with, plus the attachment refs whose bytes travel separately. Only an ordinary,
   * idle work session can travel: leads, reviews, sub-agents, hook runs and archived sessions stay where they are.
   */
  exportSession(sessionId: string): SessionBundle {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    if (leadRole(record)) throw fail('A Workspace Master or Change Master cannot be moved or copied.', 409);
    if (record.kind === 'review' || record.reviewId) throw fail('A review cannot be moved or copied.', 409);
    if (record.parentId || record.hookRun || record.sideOf) throw fail('A sub-agent, a side chat or a hidden hook run cannot be moved or copied.', 409);
    if (record.archivedAt) throw fail('An archived session cannot be moved or copied.', 409);
    const live = this.#live.get(sessionId);
    if (live?.running || live?.starting || record.state === 'running') {
      throw fail('Stop the running turn before moving or copying this session.', 409);
    }
    const meta = live?.meta ?? this.#meta(record);
    const items = settleBundleItems(this.#timeline.list(sessionId));
    const questions: Question[] = meta.questions.map((question) => ({ ...question }));
    const attachments: AttachmentRef[] = [];
    for (const id of bundleAttachmentIds(items, questions)) {
      const stored = this.#attachments.get(id);
      if (!stored) throw fail('An attachment of this session is no longer on this computer.', 409);
      const number = meta.attachmentNumbers[id] ?? stored.number;
      attachments.push({
        id: stored.id,
        name: stored.name,
        mime: stored.mime,
        size: stored.size,
        kind: stored.kind,
        ...(stored.extractedChars != null ? { extractedChars: stored.extractedChars } : {}),
        ...(number != null ? { number } : {}),
      });
    }
    return {
      version: 1,
      title: sessionLabel(record),
      ...(record.emoji ? { emoji: record.emoji } : {}),
      backend: record.backend ?? 'openrouter',
      model: record.model ?? null,
      thinking: record.thinking,
      presetId: record.presetId,
      skills: [...record.skills],
      mode: parseSessionMode(record.mode) ?? DEFAULT_SESSION_MODE,
      approvals: record.approvals ?? null,
      contextLimit: record.contextLimit ?? null,
      contextTier: record.contextTier ?? null,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      items,
      plan: sanitizePlan(meta.plan),
      questions,
      secrets: meta.secrets.map((request) => ({ ...request })),
      subagents: meta.subagents.map((info) => ({ ...info, state: info.state === 'running' ? 'interrupted' as const : info.state })),
      attachments,
      stats: {
        costUsd: bundleNumber(record.costUsd),
        inputTokens: bundleNumber(record.inputTokens),
        outputTokens: bundleNumber(record.outputTokens),
        cacheReadTokens: bundleNumber(record.cacheReadTokens),
        cacheWriteTokens: bundleNumber(record.cacheWriteTokens),
        ...(record.credits != null ? { credits: record.credits } : {}),
      },
    };
  }

  /**
   * Creates a session from a bundle and the attachments uploaded here for it (POST /api/sessions/import). The new
   * session is idle with the history seeded, and its next prompt carries a recap so the model knows the chat it did not
   * see. The source session is untouched.
   */
  async importSession(input: { scope: Scope; bundle: SessionBundle; attachments: AttachmentRef[]; sessionId?: string }): Promise<SessionSummary> {
    const { scope, bundle } = input;
    if (!bundle || typeof bundle !== 'object' || bundle.version !== 1) throw fail('Unsupported session bundle.', 400);
    if (!Array.isArray(bundle.items) || !Array.isArray(bundle.attachments) || !Array.isArray(input.attachments)) throw fail('Invalid session bundle.', 400);
    if (input.attachments.length !== bundle.attachments.length) throw fail('Invalid attachments.', 400);
    const replacement = new Map<string, AttachmentRef>();
    const numbers: Record<string, number> = {};
    bundle.attachments.forEach((source, index) => {
      const uploaded = input.attachments[index];
      const stored = uploaded && this.#attachments.get(uploaded.id);
      if (!stored) throw fail('Upload the attachments again.', 400);
      const ref: AttachmentRef = {
        id: stored.id,
        name: stored.name,
        mime: stored.mime,
        size: stored.size,
        kind: stored.kind,
        ...(stored.extractedChars != null ? { extractedChars: stored.extractedChars } : {}),
        ...(source.number != null ? { number: source.number } : {}),
      };
      replacement.set(source.id, ref);
      if (source.number != null && Number.isInteger(source.number) && source.number > 0) numbers[stored.id] = source.number;
    });
    const items = settleBundleItems(rewriteAttachmentRefs(bundle.items, replacement));
    const questions = (Array.isArray(bundle.questions) ? rewriteAttachmentRefs(bundle.questions, replacement) : [])
      .map((question) => (question.answeredAt || question.dismissedAt ? question : { ...question, dismissedAt: nowIso() }));
    const secrets = Array.isArray(bundle.secrets) ? bundle.secrets : [];
    const subagents = (Array.isArray(bundle.subagents) ? bundle.subagents : [])
      .map((info) => ({ ...info, state: info.state === 'running' ? 'interrupted' as const : info.state }));
    const backend: BackendId = bundle.backend === 'copilot' || bundle.backend === 'deepseek' ? bundle.backend : 'openrouter';
    const created = await this.create({
      scope,
      ...(input.sessionId ? { id: input.sessionId } : {}),
      title: typeof bundle.title === 'string' && bundle.title.trim() ? bundle.title : 'Imported session',
      kind: 'work',
      backend,
      model: typeof bundle.model === 'string' ? bundle.model : null,
      thinking: typeof bundle.thinking === 'string' ? bundle.thinking : 'medium',
      presetId: typeof bundle.presetId === 'string' ? bundle.presetId : null,
      skills: Array.isArray(bundle.skills) ? bundle.skills.filter((name): name is string => typeof name === 'string') : [],
      mode: typeof bundle.mode === 'string' ? bundle.mode : null,
      approvals: bundle.approvals ?? null,
      contextLimit: typeof bundle.contextLimit === 'number' ? bundle.contextLimit : null,
      contextTier: bundle.contextTier ?? null,
      softContext: true,
      remember: false,
    });
    const record = created.record;
    // The copied session carries its own identity, totals and imported history; its next prompt gets a recap.
    if (typeof bundle.createdAt === 'string') record.createdAt = bundle.createdAt;
    if (typeof bundle.updatedAt === 'string') record.updatedAt = bundle.updatedAt;
    if (typeof bundle.emoji === 'string' && bundle.emoji) record.emoji = bundle.emoji;
    record.costUsd = bundleNumber(bundle.stats?.costUsd);
    record.inputTokens = bundleNumber(bundle.stats?.inputTokens);
    record.outputTokens = bundleNumber(bundle.stats?.outputTokens);
    record.cacheReadTokens = bundleNumber(bundle.stats?.cacheReadTokens);
    record.cacheWriteTokens = bundleNumber(bundle.stats?.cacheWriteTokens);
    record.tokens = record.inputTokens + record.outputTokens;
    if (backend === 'copilot') {
      record.credits = bundleNumber(bundle.stats?.credits);
      record.copilotRecap = true;
      record.copilotRecapReason = 'imported';
    } else {
      record.piRecap = true;
      record.piRecapReason = 'imported';
    }
    const lastAssistant = [...items].reverse().find((item) => item.kind === 'assistant');
    if (lastAssistant?.kind === 'assistant') record.lastResult = lastAssistant.text.replace(/\s+/g, ' ').trim().slice(0, 200) || null;
    this.#timeline.seed(record.id, items);
    this.#saveMeta(record, {
      questions,
      secrets,
      approvals: [],
      subagents,
      background: [],
      queue: [],
      inbox: [],
      plan: sanitizePlan(bundle.plan),
      artifacts: [],
      turns: [],
      attachmentNumbers: numbers,
    });
    this.#save();
    this.#publishSummary(record);
    return this.summary(record);
  }

  // ---------- side chats (ADR-0058) ----------

  /** The side chats, newest first: kept out of every list, so the state carries them on their own. */
  sideChats(): SessionSummary[] {
    return [...this.#records.values()].filter((record) => record.sideOf).map((record) => this.summary(record));
  }

  /**
   * Starts the side chat of a session: a copy of its conversation to ask a quick question in (or a blank one), read-only,
   * out of every list and never written into the session. A session has one: the old one is discarded first.
   */
  async startSideChat(parentId: string, options: { blank?: boolean } = {}): Promise<SessionSummary> {
    const parent = this.#records.get(parentId);
    if (!parent) throw fail('session not found', 404);
    if (parent.hookRun || parent.sideOf) throw fail('A side chat cannot be opened beside a hidden run or another side chat.', 409);
    if (parent.sharedId) throw fail('A session that lives on the shared server cannot have a side chat here.', 409);
    const scope = this.#scopes.get(parent.scopeId);
    if (!scope) throw fail('The workspace of this session is gone.', 409);
    for (const old of [...this.#records.values()].filter((item) => item.sideOf === parentId)) await this.remove(old.id);
    const created = await this.create({
      scope,
      title: `Side chat · ${sessionLabel(parent)}`.slice(0, 120),
      kind: 'work',
      backend: parent.backend,
      model: parent.model,
      thinking: parent.thinking,
      presetId: parent.presetId,
      skills: parent.skills,
      mode: parent.mode,
      approvals: parent.approvals ?? null,
      contextLimit: parent.contextLimit,
      contextTier: parent.contextTier,
      softContext: true,
      remember: false,
      cwd: parent.cwd,
      sideOf: parentId,
    });
    const record = created.record;
    record.emoji = '💬';
    if (!options.blank) {
      const items = settleBundleItems(this.#timeline.list(parentId));
      if (items.length) {
        if (record.backend === 'copilot') {
          record.copilotRecap = true;
          record.copilotRecapReason = 'side';
        } else {
          record.piRecap = true;
          record.piRecapReason = 'side';
        }
        const lastAssistant = [...items].reverse().find((item) => item.kind === 'assistant');
        if (lastAssistant?.kind === 'assistant') record.lastResult = lastAssistant.text.replace(/\s+/g, ' ').trim().slice(0, 200) || null;
        this.#timeline.seed(record.id, items);
      }
    }
    this.#save();
    this.#publishSummary(record);
    return this.summary(record);
  }

  /** "Keep as a normal session": the side chat becomes an ordinary session of the workspace, with the full tools from its next prompt. */
  async keepSideChat(sideId: string): Promise<SessionSummary> {
    const record = this.#records.get(sideId);
    if (!record?.sideOf) throw fail('That is not a side chat.', 404);
    if (this.#live.get(sideId)?.running) throw fail('Wait for the answer to finish, or stop it, before keeping this chat.', 409);
    record.sideOf = null;
    record.updatedAt = nowIso();
    // The open agent holds the read-only tools: the next prompt reopens it with the tools of the session's own agent.
    await this.#closeLive(sideId);
    this.#save();
    this.#publishSummary(record);
    return this.summary(record);
  }

  /**
   * Makes a local session a pointer row to its copy on the shared server: the local conversation goes (it now lives on
   * the server), while the record keeps its scope, title, timestamps and totals, and the row opens the shared session.
   */
  async linkSharedSession(sessionId: string, sharedId: string): Promise<SessionSummary> {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sharedId)) {
      throw fail('Invalid shared session id.', 400);
    }
    await this.clearHistory(sessionId);
    record.sharedId = sharedId;
    record.updatedAt = nowIso();
    this.#save();
    this.#publishSummary(record);
    return this.summary(record);
  }

  /** Keep the model, effort and context of a user-driven session as the choice new sessions and dialogs start on. */
  #remember(record: SessionRecord): void {
    const backend: BackendId = record.backend ?? 'openrouter';
    const model = record.model || null;
    const thinking = record.thinking || null;
    const contextLimit = record.contextLimit ?? null;
    const contextTier = record.contextTier ?? null;
    const last = this.#settings.get().lastUsed?.[backend];
    if (!model) return;
    if (last?.model === model
      && last?.thinking === thinking
      && (last?.contextLimit ?? null) === contextLimit
      && (last?.contextTier ?? null) === contextTier) return;
    this.#settings.save({ lastUsed: { ...this.#settings.get().lastUsed, [backend]: { model, thinking, contextLimit, contextTier } } });
  }

  /** Refuses a session on a PI backend when the key this engine has cannot be one (see config.ts). */
  #assertKeyUsable(backend: PiBackend): void {
    const problem = backend === 'deepseek' ? deepSeekKeyProblem() : openRouterKeyProblem();
    if (problem) throw fail(problem.text, 409);
  }

  /**
   * Opens a session. PI gets its persona's prompt and tools only while it is being built, so a persona picked during the
   * chat opens it again on the same conversation: `into` is the open session that takes the new one over, keeping its
   * identity, queue, answers to "Always allow" and what it has read from outside.
   */
  async #open(record: SessionRecord, preset: Preset, model: unknown, into?: LiveSession): Promise<LiveSession> {
    if (this.#headless && record.backend === 'copilot') throw fail('Copilot CLI is available in desktop mode only.', 409);
    if (record.backend === 'copilot') return this.#openCopilot(record, preset, model as ModelInfo | null);
    // A session written by the full install cannot be reopened here: say why instead of failing to load PI.
    if (COPILOT_ONLY) throw fail(PI_UNAVAILABLE, 409);
    model = withContextLimit(model, record.contextLimit);
    const { DefaultResourceLoader, SessionManager, SettingsManager, createAgentSession, createBashToolDefinition } = await loadPiSdk();
    const agentDir = path.join(paths.root(), 'pi-agent');
    // Read the policy on every tool call, not once here: the session's own mode, the global mode, the deny
    // list and "Always allow" can all change while the session stays open.
    const permissionPolicy = () => this.#policyFor(record);
    const sessionAllowed = into?.sessionAllowed ?? new Set<string>();
    // Injection containment: what this session has read from outside, and the hosts it has legitimately used.
    const taint = into?.taint ?? newTaint();
    if (!into) for (const source of record.taintedBy ?? []) markTainted(taint, source);
    const liveRef: { current: LiveSession | null } = { current: null };
    const uiTools = this.#ui && !record.sideOf && this.#uiAllowed(preset) ? this.#uiTools(record) : [];
    const notesAllowed = !preset.tools?.length || preset.tools.includes('read_my_notes');
    // A preset with an explicit tool list only gets the emoji guidance when it can call the tool.
    // A lead (Workspace Master, Change Master) has no emoji at all, so it neither gets the tool nor the guidance.
    const emojiAllowed = !leadRole(record) && (!preset.tools?.length || preset.tools.includes('set_session_emoji'));
    // Any session may name itself, so the guidance follows the tool rather than the preset's job.
    const renameAllowed = !record.openspec?.stage && (!preset.tools?.length || preset.tools.includes('rename_session'));
    const artifactsAllowed = !preset.tools?.length || preset.tools.includes('publish_artifact');
    // Guidance that names a tool is only given when the session has the tool. Headless turns and
    // autopilot sessions have no ask-card tools (ADR-0052): they ask in their reply instead.
    const cardsAllowed = !this.#headless && askCardsAllowed(record.mode);
    const askAllowed = cardsAllowed && (!preset.tools?.length || preset.tools.includes('ask_user'));
    const planAllowed = canPlanWith(preset);
    const finishCheck = !record.hookRun;
    const withFinish = finishCheck ? preset.excludeTools?.filter((name) => name !== 'suggest_next_steps') : preset.excludeTools;
    const excludedTools = withFinish?.includes('bash') ? [...withFinish, ...BACKGROUND_TOOLS] : withFinish;
    // HOWLNESS_RETRY_BASE_MS shortens the waits of PI's own provider retries as well as ours (tests of failure handling).
    const retryBase = Number(process.env.HOWLNESS_RETRY_BASE_MS);
    const sessionSettings = SettingsManager.inMemory({
      ...(record.contextLimit == null ? {} : { compaction: { reserveTokens: Math.min(16_384, Math.floor(record.contextLimit / 4)) } }),
      ...(retryBase > 0 ? { retry: { baseDelayMs: retryBase } } : {}),
    } as never);

    const parts = harnessParts({
      backend: 'pi',
      presetPrompt: preset.systemPromptAppend,
      emoji: emojiAllowed,
      rename: renameAllowed && !leadRole(record),
      ask: askAllowed,
      plan: planAllowed,
      nextSteps: finishCheck,
      ui: uiTools.length > 0,
      notes: notesAllowed,
      artifacts: artifactsAllowed,
      lead: !!leadRole(record),
      solo: !leadRole(record),
      untrusted: true,
      capabilities: capabilitySummary(capabilitySnapshot(record.cwd, this.#settings.get().cliTools, record.scopeId), cardsAllowed && (!preset.tools?.length || preset.tools.includes('request_capability'))),
      contributed: this.#contributedPrompt(record),
    });
    const loader = new DefaultResourceLoader({
      cwd: record.cwd,
      agentDir,
      settingsManager: sessionSettings,
      noExtensions: true,
      additionalSkillPaths: skillPaths(record.cwd),
      skillsOverride: (base) => {
        const off = disabledSkillFiles(record.cwd, record.scopeId);
        if (off.size === 0) return base;
        return { ...base, skills: base.skills.filter((skill) => !off.has(path.resolve(skill.filePath))) };
      },
      appendSystemPrompt: parts.map((part) => part.text),
      extensionFactories: [
        permissionExtension({
          runId: () => liveRef.current?.runId ?? '',
          policy: permissionPolicy,
          autoApprove: (call) => this.#autoApprove(record, call),
          classify: (toolName, input) => this.#headless && toolName === 'device_tool'
            ? 'allow' // The initiating client enforces its own tool authority and approvals.
            : this.#classify(record, toolName, input, sessionAllowed),
          taintReason: (toolName, input) => this.#headless && toolName === 'device_tool'
            ? null
            : taintReason(toolName, input, taint, this.#taintContext(record)),
          onApproved: (toolName, input) => noteHosts(taint, toolName, input),
          onUntrusted: (source) => {
            markTainted(taint, source);
            if ((record.taintedBy?.length ?? 0) === taint.sources.length) return;
            record.taintedBy = [...taint.sources];
            this.#save();
            this.#publishSummary(record);
          },
          request: (request) => this.#requestApproval(liveRef.current, request),
          beforeHook: async (toolName, input) => (liveRef.current ? this.#hooksBeforeTool(liveRef.current, toolName, input) : {}),
          afterHook: async (toolName, input, resultText, ok) => {
            if (!liveRef.current) return undefined;
            const replaced = await this.#hooksAfterTool(liveRef.current, toolName, input, resultText, ok, liveRef.current.record.branch ?? null);
            // The plan reminder rides on the result: no steering, no extra turn.
            const footer = ok ? this.#planFooter(record.id, toolName) : null;
            return footer ? `${replaced ?? resultText}${footer}` : replaced;
          },
          // The user's My Notes are off-limits to every tool, whatever the policy.
          notesDir: paths.notes(),
          // A command that gives no timeout gets the default, so a hung one ends with a message the agent can act on.
          shellTimeout: (toolName, input) => shellTimeout(toolName, input, this.#resilience()),
          // The CLI tool settings are read at every call, so a change in Customize binds the running session too.
          deny: (toolName, input) => {
            const denial = (leadRole(record) ? masterShellDenial(toolName, input) : null) ?? (toolName.startsWith('mcp__')
              ? disabledMcpToolDenial(toolName, '', sessionDisabledMcpTools(record.cwd, record.mcp ?? [], record.scopeId))
              : cliToolDenial(toolName, input, this.#settings.get().cliTools, record.scopeId));
            this.#logUsage(record, toolName, input, !!denial);
            return denial;
          },
        }),
        trimExtension({
          sessionId: record.id,
          enabled: () => record.smartCompact !== false,
          cold: () => {
            const last = liveRef.current?.lastCallAt ?? Date.parse(record.lastTurnEndedAt ?? '');
            return Number.isFinite(last) && Date.now() - last >= cacheLifetime(record.model);
          },
          rewrite: () => {
            const cost = (this.#models.find(record.model) as { cost?: { input?: number; cacheRead?: number; cacheWrite?: number } } | null)?.cost;
            return cost?.cacheRead ? Math.max(cost.input ?? 0, cost.cacheWrite ?? 0) / cost.cacheRead : undefined;
          },
          state: () => ({ through: record.trimmedThrough }),
          save: (state) => {
            record.trimmedThrough = state.through;
            this.#save();
          },
          spare: (tokens) => {
            if (liveRef.current) liveRef.current.trimSpare = tokens;
          },
        }),
        measureExtension({
          measured: (size, sent) => {
            const live = liveRef.current;
            if (!live) return;
            live.contextSize = size;
            if (live.startMeasured) return;
            live.startMeasured = true;
            const instructions = instructionSizes(parts);
            const own = Object.values(instructions).reduce((sum, value) => sum + value, 0);
            const system = Math.max(0, tokensOfText(sent.system) - own);
            const repo = Math.min(system, repoInstructionTokens(record.cwd));
            this.#costs.start(record, { instructions, definitions: sent.definitions, system: { 'Repo instructions': repo, 'PI system prompt and skills': system - repo } });
          },
        }),
        ...(await mcpExtensionFactories(record.cwd, record.sideOf ? [] : record.mcp ?? [], record.scopeId)),
        ...(this.#headless ? [(pi: ExtensionAPI) => {
          pi.on('before_agent_start', (event) => ({
            systemPrompt: `${event.systemPrompt}\n\n${this.#headless!.guidance(record.id)}`,
          }));
        }] : []),
      ],
    });
    await loader.reload();

    const manager = record.piFile && fs.existsSync(record.piFile)
      ? SessionManager.open(record.piFile, paths.piSessions(), record.cwd)
      : SessionManager.create(record.cwd, paths.piSessions());

    const host = this.#toolHost(record);
    // describedBash replaces PI's own definition of the shell. It goes in before the filters below, so a session without
    // one (a preset's tool list, a read-only side chat) stays without one.
    // Pass the already loaded SDK factory. A static SDK import in the helper breaks the Copilot-only bundle.
    const { describedBash } = await import('./pi/described-bash.js');
    let customTools = [...createCustomTools(host), ...uiTools, describedBash(record.cwd, createBashToolDefinition)];
    if (record.sideOf) customTools = customTools.filter((tool) => !SIDE_CHAT_BLOCKED.has(tool.name));
    const presetTools = presetToolList(preset, finishCheck, !!record.parentId);
    const configuredTools = presetTools && record.costReview ? [...presetTools, 'read_costs'] : presetTools;
    let allowedTools = configuredTools;
    if (!cardsAllowed) {
      allowedTools = configuredTools?.filter((name) => !ASK_CARD_TOOLS.has(name));
      customTools = customTools.filter((tool) => !ASK_CARD_TOOLS.has(tool.name) && (!allowedTools || allowedTools.includes(tool.name)));
    }
    if (this.#headless) {
      const filteredTools = allowedTools;
      const deviceTool: ToolDefinition<any> = {
        name: 'device_tool',
        label: 'Use this device',
        description: 'Call a device tool offered by the client that started this turn. Use the exact name and arguments from its catalog.',
        parameters: {
          type: 'object',
          properties: { name: { type: 'string' }, args: { type: 'object', additionalProperties: true } },
          required: ['name', 'args'],
        },
        executionMode: 'sequential',
        async execute(_id, { name, args }, signal) {
          const result = await remote.execute(record.id, name, args, signal);
          return {
            content: [{ type: 'text', text: result.text }, ...(result.image ? [{ type: 'image' as const, ...result.image }] : [])],
            details: {},
            isError: !result.ok,
          };
        },
      };
      const remote = this.#headless;
      customTools.push(deviceTool);
      // No preset list means PI's default tools (its own read/edit/write/bash plus these): `+device_tool` adds one
      // without freezing that default into a list here. An explicit preset list must still see device_tool.
      allowedTools = filteredTools ? [...new Set([...filteredTools, 'device_tool'])] : ['+device_tool'];
    }

    const { session } = await createAgentSession({
      cwd: record.cwd,
      agentDir,
      modelRuntime: this.#models.runtime ?? undefined,
      model: model as never,
      thinkingLevel: record.thinking as never,
      sessionManager: manager,
      resourceLoader: loader,
      settingsManager: sessionSettings,
      customTools: customTools as never,
      tools: allowedTools,
      excludeTools: excludedTools?.length ? excludedTools : undefined,
    });

    // A PI transcript records tools it removed, and reopening the conversation would keep the ask cards out of a
    // session that is back in normal mode (ADR-0052). Activate them again when this mode allows them and the preset does.
    if (cardsAllowed) {
      const active = session.getActiveToolNames();
      const back = [...ASK_CARD_TOOLS].filter((name) => !!session.getToolDefinition(name) && !active.includes(name));
      if (back.length) session.setActiveToolsByName([...active, ...back]);
    }

    record.piFile = manager.getSessionFile() ?? record.piFile ?? null;
    this.#save();

    const meta = into?.meta ?? this.#meta(record);
    const opened: LiveSession = {
      record,
      session,
      copilot: null,
      presetId: preset.id,
      mode: parseSessionMode(record.mode) ?? DEFAULT_SESSION_MODE,
      runId: null,
      running: false,
      settleResolve: null,
      settleReject: null,
      lastText: '',
      thinkingText: '',
      providerError: null,
      lastPrompt: '',
      lastAttachments: [],
      lastQuotes: [],
      sessionAllowed,
      taint,
      questions: new Map(),
      secrets: new Map(),
      approvals: new Map(),
      unsubscribe: () => undefined,
      meta,
      steering: [],
      steered: new Set(),
      holdQueue: false,
      starting: false,
      canPlan: planAllowed,
      canSuggest: finishCheck,
    };
    const live = into ?? opened;
    if (into) {
      into.unsubscribe();
      // Its MCP servers are its own processes: they close with it, the new session starts its own.
      await into.session?.extensionRunner.emit({ type: 'session_shutdown', reason: 'reload' }).catch(() => undefined);
      into.session?.dispose();
      Object.assign(into, { session, presetId: opened.presetId, mode: opened.mode, canPlan: opened.canPlan, canSuggest: opened.canSuggest, lastContext: undefined, lastWorkspace: undefined, lastApprovals: undefined });
    }
    liveRef.current = live;

    try {
      await session.bindExtensions({ mode: 'print' });
    } catch {
      // hooks still work without UI bindings
    }

    live.unsubscribe = session.subscribe((event) => this.#onEvent(live, event));
    return live;
  }

  /** Connects the Copilot CLI side of a record, with the MCP tools its current mode allows. */
  async #connectCopilot(
    record: SessionRecord,
    liveRef: { current: LiveSession | null },
    model: ModelInfo | null,
    early: CopilotEvent[],
  ): Promise<CopilotSession> {
    return this.#copilot.reopenSession({
      cwd: record.cwd,
      sessionId: record.copilotSessionId ?? null,
      model: model?.id ?? null,
      thinking: record.thinking,
      contextTier: record.contextTier,
      mcpServers: [...copilotMcpServers(record.cwd, record.sideOf ? [] : record.mcp ?? [], record.scopeId), ...this.#howlnessMcp(record)],
      onEvent: (event) => {
        const live = liveRef.current;
        if (live) this.#onCopilotEvent(live, event);
        else early.push(event);
      },
      onPermission: (request) => this.#copilotApproval(liveRef.current, request),
      onQuestion: (request) => this.#copilotQuestion(liveRef.current, request),
      onExit: (error) => {
        const live = liveRef.current;
        if (live) this.#copilotExited(live, error);
      },
    });
  }

  /**
   * Open (or resume) the Copilot CLI side of a session. The CLI keeps the model
   * context; our `.timeline.jsonl` stays the app's own transcript.
   */
  async #openCopilot(record: SessionRecord, preset: Preset, model: ModelInfo | null): Promise<LiveSession> {
    void preset;
    const meta = this.#meta(record);
    const liveRef: { current: LiveSession | null } = { current: null };
    // Events of the opening itself (a resume that failed, a model the CLI kept) arrive before the live
    // session exists: hold them and play them once it does, so their notices reach the user.
    const early: CopilotEvent[] = [];
    const previousId = record.copilotSessionId ?? null;
    const session = await this.#connectCopilot(record, liveRef, model, early);
    const live: LiveSession = {
      record,
      session: null,
      copilot: session,
      presetId: preset.id,
      mode: parseSessionMode(record.mode) ?? DEFAULT_SESSION_MODE,
      runId: null,
      running: false,
      settleResolve: null,
      settleReject: null,
      lastText: '',
      thinkingText: '',
      providerError: null,
      lastPrompt: '',
      lastAttachments: [],
      lastQuotes: [],
      sessionAllowed: new Set(),
      taint: (() => {
        const state = newTaint();
        for (const source of record.taintedBy ?? []) markTainted(state, source);
        return state;
      })(),
      questions: new Map(),
      secrets: new Map(),
      approvals: new Map(),
      unsubscribe: () => undefined,
      meta,
      steering: [],
      steered: new Set(),
      holdQueue: false,
      starting: false,
      canPlan: canPlanWith(preset),
      canSuggest: !record.hookRun && this.#engineUrl() !== null,
    };
    liveRef.current = live;
    if (previousId && session.id !== previousId) {
      // The CLI could not resume the conversation and started an empty one: it has neither the harness
      // instructions nor anything said so far. Send both with the next prompt (see #prepareAndPrompt).
      record.copilotGreeted = false;
      record.copilotRecap = true;
      record.copilotRecapReason = 'lost';
      record.copilotCreditsBefore = record.credits ?? 0;
    }
    record.copilotSessionId = session.id;
    for (const event of early.splice(0)) this.#onCopilotEvent(live, event);
    Object.assign(record, session.contextSelection());
    const actualModel = session.currentModelId();
    if (actualModel) record.model = `copilot/${actualModel}`;
    const catalogModel = actualModel ? session.catalog().models.find((entry) => entry.id === actualModel) : null;
    record.contextWindow = windowOf(this.#copilot.findModel?.(actualModel) ?? catalogModel, record.contextTier) ?? record.contextWindow ?? null;
    this.#save();
    return live;
  }

  /**
   * What a backend's catalogue offers right now: the Copilot CLI's cached list, or PI's own (which waits for its runtime).
   * A host that has not loaded a catalogue contributes none, and an empty catalogue judges nothing in the whitelist.
   */
  async #catalogueOf(backend: BackendId): Promise<ModelInfo[]> {
    if (backend === 'copilot') return this.#copilot.cachedModels?.() ?? [];
    return piModelsFor(await this.#models.list().catch(() => [] as ModelInfo[]), backend, this.#models.fake);
  }

  /** Resolve a model reference for a Copilot session, falling back to the CLI's current model. */
  #copilotModel(reference: string | null | undefined): ModelInfo | null {
    const found = this.#copilot.findModel(reference ?? null);
    if (found) return found;
    return this.#copilot.findModel(this.#copilot.defaultModelReference());
  }

  async #ensureLive(record: SessionRecord): Promise<LiveSession> {
    const existing = this.#live.get(record.id);
    if (existing) return existing;
    const opening = this.#opening.get(record.id);
    if (opening) return opening;
    let model: unknown;
    if (record.backend === 'copilot') {
      model = this.#copilotModel(record.model);
    } else {
      // A session resumed in the first seconds after boot must wait for the PI runtime like a new one does (#create):
      // opened before it, the session built its own runtime from the models file on disk (in fake mode the previous
      // engine's mock provider URL) and its first turn hung on a dead port.
      if (!this.#models.runtime) await this.#models.whenReady().catch(() => undefined);
      if (!this.#models.runtime && !COPILOT_ONLY) {
        throw fail(`The model runtime is not ready. Check the ${BACKEND_NAMES[record.backend ?? 'openrouter']} key in Settings.`, 409);
      }
      model = this.#models.find(record.model);
    }
    const opened = this.#open(record, this.#presetFor(record), model).then((live) => {
      this.#live.set(record.id, live);
      return live;
    }).finally(() => this.#opening.delete(record.id));
    this.#opening.set(record.id, opened);
    return opened;
  }

  // ---------- prompts ----------

  /**
   * A message that arrives while the turn is running is queued by default; the
   * user can edit, reorder, remove or steer it (`steerQueued`: it joins the running
   * turn), or on Copilot send it now (which interrupts the turn).
   * `steer` marks the queued message to join the running turn at its next step (ADR-0053): it stays in the queue
   * until the agent has read it, so a Stop or a failure in between never loses it.
   */
  async message(
    sessionId: string,
    text: string,
    attachments: AttachmentRef[] = [],
    options: {
      mode?: 'queue' | 'now' | 'steer' | 'interrupt';
      steer?: boolean;
      from?: MessageOrigin;
      quotes?: SentQuote[];
      note?: string;
      /** The session that wrote it (message_session), or the one an app report is about. */
      sender?: MessageSender;
      /** A retry of the last message: the thread already shows it, so no second bubble. */
      retry?: boolean;
      /** The page's own id for this prompt: echoed on the queued item or the timeline item that replaces its optimistic row. */
      clientId?: string;
      canStart?: () => boolean;
      /** The note howlness sends after it refused a call: it keeps the count of follow-ups in a row, as a hook's does. */
      afterRefusal?: boolean;
    } = {},
  ): Promise<{ queued: boolean; item?: QueuedMessage }> {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    if (record.cwd && !fs.existsSync(record.cwd)) {
      throw fail('The folder of this session is gone (its worktree was removed): the chat can be read but not continued. Start a new session.', 409);
    }
    ({ text, attachments } = this.numberAttachments(sessionId, attachments, text));
    const live = await this.#ensureLive(record);
    if (options.canStart && !options.canStart()) throw fail('This turn was cancelled before it could start.', 409);
    if (options.from !== 'hook' && !options.afterRefusal) live.refusalFollowUps = 0;
    if (!options.from && !options.sender) {
      this.#remember(record);
      this.#backgroundWakes.delete(sessionId);
      // The user is involved again: leads get a fresh allowance of recoveries.
      if (record.recoveries) { record.recoveries = 0; this.#save(); }
    }
    const mode = options.mode ?? (options.steer ? 'steer' : 'queue');
    if (mode === 'interrupt') {
      if (!live.copilot?.running || !live.running || live.interrupting || live.stopBy || live.silentPlanTurn) {
        throw fail('There is no active Copilot turn to interrupt.', 409);
      }
      if (!text.trim() && !options.quotes?.length && !attachments.length) throw fail('Add instructions before interrupting.', 400);
      const previous = [live.lastPrompt, quotesPrompt(live.lastQuotes)].filter(Boolean).join('\n');
      const interrupt = live.interrupting = { cancelled: false, revoked: false };
      try {
        await this.abort(sessionId, 'user', true);
        if (interrupt.revoked || !interrupt.cancelled || live.copilot.running || live.running || live.starting || this.#live.get(sessionId) !== live) {
          throw fail('Copilot could not continue safely. Your message was not sent.', 409);
        }
        options.note = continuationNote(previous);
      } finally {
        live.interrupting = undefined;
      }
    }
    if (live.running || live.starting) {
      if (options.canStart) throw fail('This session already has an active turn.', 409);
      if (mode === 'steer' && live.running) {
        if (live.copilot) {
          throw fail('The Copilot CLI backend cannot take steering text mid-turn. It can be queued instead.', 409);
        }
      }
      if (mode === 'queue' || mode === 'steer' || !live.running) {
        const steering = mode === 'steer' && !live.copilot;
        const item = this.#enqueue(live, text, attachments, options.from, options.quotes, options.sender, options.clientId, steering);
        if (steering) void this.#deliverSteers(live);
        return { queued: true, item };
      }
      // Send now: stop the running turn, then send this message as the next one.
      await this.abort(sessionId);
    }
    const started = await this.#startRun(live, text, attachments, options.from, options.quotes, options.note, options.sender, options.retry === true, options.clientId);
    started.settled.catch((error) => this.#failRun(live, error));
    return { queued: false };
  }

  async steer(sessionId: string, text: string): Promise<void> {
    await this.message(sessionId, text, [], { mode: 'steer' });
  }

  /**
   * Hands the queue's `steering` messages to PI, which gives them to the model after the current step. One that cannot be
   * handed over now (the turn is starting, checking its answer, or running a hidden plan reminder) stays queued: the
   * next step tries again, and a turn that ends first sends it as the next prompt.
   */
  async #deliverSteers(live: LiveSession): Promise<void> {
    const session = live.session;
    if (!session || live.steerBusy) return;
    const { record, meta } = live;
    const run = live.runId;
    const ready = () => live.running && live.runId === run && session.agent.state.isStreaming
      && !live.stopBy && !live.hookSettling && !live.silentPlanTurn;
    live.steerBusy = true;
    let item: QueuedMessage | undefined;
    try {
      while (ready()) {
        item = meta.queue.find((entry) => entry.steering && !live.steered.has(entry.id));
        if (!item) return;
        const { id, text, attachments = [], quotes, sender } = item;
        let sent = text;
        let notes: string[] = [];
        // The user's own words pass their prompt hooks here too: joining a turn is no way around them.
        if (!item.from && this.#hooks && !record.hookRun) {
          this.#hooks.resetTurn(record.id);
          const hooked = await this.#fireHooks(record, { trigger: 'user-prompt', prompt: text, text });
          if (hooked.deny) {
            if (!meta.queue.includes(item)) continue;
            meta.queue = meta.queue.filter((entry) => entry.id !== id);
            this.#appendUser(live, text, attachments, undefined, quotes, sender ?? undefined, item.clientId);
            const refused: TimelineItem = { kind: 'error', id: timelineItemId('err'), at: nowIso(), text: `Not sent to the agent: ${hooked.deny.reason}` };
            this.#timeline.append(record.id, refused);
            this.#hub.publish({ type: 'timeline.item', sessionId: record.id, item: refused });
            this.#saveMeta(record, meta);
            this.#publishQueue(live);
            this.#publishSummary(record);
            continue;
          }
          if (hooked.prompt) sent = hooked.prompt;
          notes = hooked.context;
        }
        let prompt = await this.#composePrompt(live, sent, attachments, quotes, undefined, true);
        if (sender) prompt = `${senderNote(sender)}\n\n${prompt}`;
        if (notes.length) prompt = `${hookNoteText(notes, 'Notes from the user\'s agentic hooks:')}\n\n${prompt}`;
        // A prompt with pictures steers them too: a text-only steer would hand the agent a reference to an image it
        // never received.
        const images = attachments.length ? await this.#imagesOf(attachments) : [];
        // Edited, removed or stopped while it was being prepared: look again.
        if (!ready() || !meta.queue.includes(item) || !item.steering || item.text !== text) continue;
        live.steered.add(id);
        await session.steer(midTaskPrompt(id, prompt, live.canPlan !== false),
          images.length ? images.map((image) => ({ type: 'image' as const, ...image })) : undefined);
        if (!live.steered.has(id)) this.#withdrawSteer(live, id);
      }
    } catch (error) {
      // It stays in the queue as an ordinary message, so nothing the user wrote is lost.
      if (item) {
        live.steered.delete(item.id);
        item.steering = undefined;
        this.#saveMeta(record, meta);
        this.#publishQueue(live);
      }
      this.#hub.publish({ type: 'notice', sessionId: record.id, level: 'warn', text: `The message could not join the running turn, so it waits in the queue: ${messageOf(error)}` });
    } finally {
      live.steerBusy = false;
    }
  }

  /** The agent has read a mid-task message: it leaves the queue for the thread, and the turn now owes it an answer. */
  #acceptSteer(live: LiveSession, id: string): void {
    live.steered.delete(id);
    const { record, meta } = live;
    const item = meta.queue.find((entry) => entry.id === id);
    if (!item) return;
    meta.queue = meta.queue.filter((entry) => entry.id !== id);
    // An answer the turn was holding for its finish checks was given before this message: it is not the last one now.
    const held = live.pendingReply;
    if (held?.text.trim() && !isQuietReply(held.text)) {
      if (this.#hasOutputHooks(live)) live.carriedReply = held.text;
      else this.#publishReply(live, held);
    }
    live.pendingReply = undefined;
    live.lastReply = undefined;
    live.standingReplyId = undefined;
    live.finalReplyId = undefined;
    live.lastText = '';
    live.nextStepsChecked = false;
    live.nextStepsRetried = false;
    live.statusReports = undefined;
    live.answerPublished = false;
    live.answerRetried = false;
    live.quietFinal = false;
    if (!item.from) {
      live.notificationReply = false;
      live.turnFrom = undefined;
      live.planNudged = false;
      if (live.turnWork) {
        live.turnWork.internal = false;
        live.turnWork.planReplyPending = false;
      }
      for (const host of hostsIn(item.text)) live.taint.hosts.add(host);
      this.#limits.begin(record.id);
      if (record.kind === 'workspace-master') record.requestAt = nowIso();
    }
    this.#appendUser(live, item.text, item.attachments ?? [], item.from ?? undefined, item.quotes, item.sender ?? undefined, item.clientId, undefined, true);
    this.#saveMeta(record, meta);
    this.#publishQueue(live);
    this.#publishSummary(record);
  }

  /** Takes one mid-task message back from PI; false when the agent is already reading it. */
  #withdrawSteer(live: LiveSession, id: string): boolean {
    live.steered.delete(id);
    return !!live.session && withdrawSteer(live.session, (message) => message.role === 'user' && midTaskId(textOfContent(message.content)) === id);
  }

  /** Before the user changes a queued message: PI must not hold the old one. */
  #takeBackSteer(live: LiveSession | undefined, id: string): void {
    if (live?.steered.has(id) && !this.#withdrawSteer(live, id)) {
      live.steered.add(id);
      throw fail('The agent is already reading this message, so it can no longer be changed.', 409);
    }
  }

  /** The turn is over or stopping: unread messages go back to the queue, as ordinary ones when `release` is set. */
  #withdrawSteers(live: LiveSession, release: boolean): void {
    for (const id of [...live.steered]) this.#withdrawSteer(live, id);
    if (!release || !live.meta.queue.some((item) => item.steering)) return;
    for (const item of live.meta.queue) item.steering = undefined;
    this.#saveMeta(live.record, live.meta);
    this.#publishQueue(live);
  }

  /** Record receipt before attempting delivery. No queue event or editable item is created. */
  async #receiveSessionMessage(
    sessionId: string,
    text: string,
    from: MessageOrigin,
    sender: MessageSender,
    options: Pick<InboxMessage, 'notifySessionId' | 'parentQuestion' | 'quiet' | 'attachments'> = {},
  ): Promise<MessageDelivery> {
    const { record, meta } = this.#metaOf(sessionId);
    if (record.archivedAt) throw fail('that session is archived', 409);
    if (record.cwd && !fs.existsSync(record.cwd)) throw fail('the folder of that session is gone', 409);
    const { attachments, ...rest } = options;
    // Files sent along take this session's numbers now, so the text and the files agree whenever the message is read.
    const numbered = attachments?.length ? this.numberAttachments(sessionId, attachments, text) : null;
    const item: InboxMessage = { id: shortId('qm'), text: numbered?.text ?? text, createdAt: nowIso(), from, sender, ...rest, ...(numbered ? { attachments: numbered.attachments } : {}) };
    meta.inbox.push(item);
    try {
      this.#saveMeta(record, meta);
    } catch (error) {
      meta.inbox.pop();
      throw error;
    }
    this.#refreshContacts();
    return this.#deliverInbox(record, item.id);
  }

  async #deliverInbox(record: SessionRecord, receivedId?: string): Promise<MessageDelivery> {
    if (this.#disposed || record.archivedAt || this.#records.get(record.id) !== record) return 'queued';
    const meta = this.#meta(record);
    if (!meta.inbox.length || this.#coordinated(record.id)?.waitingOn) return 'queued';
    if (!this.#live.get(record.id)?.running && (record.stoppedBy || meta.inbox.every((item) => item.quiet))) return 'queued';
    try {
      const live = this.#live.get(record.id) ?? await this.#ensureLive(record);
      const item = live.meta.inbox[0];
      if (!item || this.#disposed || record.archivedAt || this.#records.get(record.id) !== record
        || live.holdQueue || live.starting || this.#coordinated(record.id)?.waitingOn) return 'queued';
      if (live.running) {
        const session = live.session;
        if (!session?.agent.state.isStreaming || live.stopBy || live.hookSettling || live.inboxSteerId) return 'queued';
        const run = live.runId;
        live.inboxSteerId = item.id;
        try {
          const attachments = item.attachments ?? [];
          const text = attachments.length || item.quotes?.length
            ? await this.#composePrompt(live, item.text, attachments, item.quotes) : item.text;
          const images = attachments.length ? await this.#imagesOf(attachments) : [];
          if (live.runId !== run || !session.agent.state.isStreaming || live.stopBy || live.hookSettling
            || this.#coordinated(record.id)?.waitingOn || live.inboxSteerId !== item.id) {
            if (live.inboxSteerId === item.id) live.inboxSteerId = undefined;
            return 'queued';
          }
          const prompt = this.#inboxPrompt(record, item, text, true);
          await session.sendCustomMessage({
            customType: SESSION_INBOX_MESSAGE,
            content: images.length ? [{ type: 'text', text: prompt }, ...images.map((image) => ({ type: 'image' as const, ...image }))] : prompt,
            details: item.id,
            display: false,
          }, { deliverAs: 'steer', triggerTurn: true });
        } catch (error) {
          live.inboxSteerId = undefined;
          throw error;
        }
        return receivedId === undefined || item.id === receivedId ? 'steer' : 'queued';
      }
      if (record.stoppedBy) return 'queued';
      live.queuedMs = Math.max(0, Date.now() - Date.parse(item.createdAt));
      const started = await this.#startRun(live, item.text, item.attachments ?? [], item.from ?? undefined, item.quotes, undefined,
        item.sender ?? undefined, false, item.clientId, false, item);
      started.settled.catch((error) => this.#failRun(live, error));
      return (receivedId === undefined || item.id === receivedId) && !meta.inbox.includes(item) ? 'started' : 'queued';
    } catch (error) {
      console.error(`[session] inbox for ${record.id}: ${messageOf(error)}`);
      return 'queued';
    }
  }

  #inboxPrompt(record: SessionRecord, item: InboxMessage, text: string, duringTurn = false): string {
    if (item.from === 'app') {
      if (item.parentQuestion) {
        return duringTurn ? `${text}\n\nHandle this question from another session as part of your current turn; it does not replace the user's request.` : text;
      }
      if (!isAppNotification(item.text)) return text;
      if (item.sender?.commandId) {
        return duringTurn
          ? `<session_report>\n${text}\n</session_report>\n\nThis arrived during your current turn, about a command you started in the background. Take it into account and carry on with the user's task. If the command failed, say so in your reply.`
          : `${text}\n\n${BACKGROUND_RULE}`;
      }
      return duringTurn
        ? `<session_report>\n${text}\n</session_report>\n\nThis report arrived during your current turn. Take it into account as needed and continue the user's task. It does not replace their request or require a separate reply.`
        : `${text}\n\n${this.#toolNames(record, notificationRule(leadRole(record)))}`;
    }
    return item.sender ? `${senderNote(item.sender)}\n\n${text}` : text;
  }

  #acceptInbox(live: LiveSession, item: InboxMessage): void {
    if (live.meta.inbox[0] !== item) return;
    live.meta.inbox.shift();
    if (item.notifySessionId) this.#reports.asked(live.record.id, item.notifySessionId);
    try {
      this.#appendUser(live, item.text, item.attachments ?? [], item.from ?? undefined, item.quotes, item.sender ?? undefined, item.clientId, item.id);
      this.#saveMeta(live.record, live.meta);
    } catch (error) {
      console.error(`[session] could not save the inbox receipt for ${live.record.id}: ${messageOf(error)}`);
      this.#hub.publish({ type: 'notice', sessionId: live.record.id, level: 'error', text: 'The session message reached the backend but its delivery could not be saved.' });
    }
    this.#refreshContacts();
  }

  #withdrawInbox(live: LiveSession): void {
    if (live.session && live.inboxSteerId) withdrawInboxSteer(live.session, live.inboxSteerId);
    live.inboxSteerId = undefined;
  }

  // ---------- hand-off: continue on another backend or model ----------

  /**
   * Continues a session in a new one on another backend or model: same workspace, folder, preset, skills, mode and
   * approvals, started by the old one. Its first prompt is a hand-off summary of the old session, written by a model
   * (the target model when it is a PI model, else the old session's PI model, else the default one) or, when no model
   * can write it, assembled from the transcript and plan. The old session is left as it was, with a link to the new one.
   */
  async handoff(sessionId: string, input: { backend?: string | null; model?: string | null }): Promise<HandoffResult> {
    const askedBackend = parseBackend(String(input.backend ?? ''));
    if (COPILOT_ONLY && askedBackend && isPiBackend(askedBackend)) throw fail(PI_UNAVAILABLE, 409);
    const old = this.#records.get(sessionId);
    if (!old) throw fail('session not found', 404);
    if (old.parentId) throw fail('A sub-agent cannot be continued on its own: continue the session that started it.', 409);
    // A hand-off starts a second session, and a workspace has one Workspace Master and a change one Change Master: a lead
    // moves in place instead (switchBackend).
    if (old.kind === 'review' || leadRole(old)) {
      throw fail('Only work sessions can be continued on another backend or model, not the Workspace Master, a Change Master or a review.', 409);
    }
    if (old.cwd && !fs.existsSync(old.cwd)) {
      throw fail('The folder of this session is gone (its worktree was removed), so it cannot be continued there.', 409);
    }
    const scope = this.#scopes.get(old.scopeId);
    if (!scope) throw fail('The workspace of this session is gone.', 409);
    const backend = askedBackend;
    if (!backend) throw fail('Pick a backend: openrouter (PI), deepseek (PI) or copilot.', 400);
    if (this.#headless && backend === 'copilot') throw fail('Copilot CLI is available in desktop mode only.', 409);
    if (backend === 'copilot') {
      if (!(await this.#copilot.ready())) {
        throw fail(this.#copilot.cachedStatus()?.error ?? 'GitHub Copilot CLI is not ready. Install and sign in to it, then check Settings.', 409);
      }
      // Its catalog loads on first use: a user on OpenRouter may never have opened it.
      await this.#copilot.listModels().catch(() => []);
    }
    let model: string | undefined;
    try {
      model = this.validChoices({ model: input.model ?? undefined }, backend).model;
    } catch (error) {
      throw fail(messageOf(error), 400);
    }
    const oldBackend = old.backend ?? 'openrouter';
    if (backend === oldBackend && (model ?? null) === (old.model ?? null)) {
      throw fail('That is the backend and model this session already runs on.', 400);
    }

    const { meta } = this.#metaOf(old.id);
    const source: HandoffSource = {
      id: old.id,
      title: sessionLabel(old),
      backend: oldBackend,
      model: old.model ?? null,
      cwd: old.cwd ?? null,
      branch: old.branch ?? null,
      items: this.#timeline.list(old.id),
      plan: meta.plan,
      artifacts: this.#artifactList(old.id),
    };
    const written = await this.#writeHandoffSummary(source, isPiBackend(backend) ? model ?? null : null);

    const { record } = await this.create({
      scope,
      title: sessionLabel(old),
      presetId: old.presetId,
      backend,
      model: model ?? null,
      thinking: old.thinking,
      mode: old.mode ?? null,
      skills: [...(old.skills ?? [])],
      cwd: old.cwd || undefined,
      mcp: old.mcp ?? null,
      approvals: old.approvals ?? null,
      launchedBy: old.id,
    });
    // Same checkout: the new session shows the old one's branch and worktree.
    record.branch = old.branch ?? record.branch ?? null;
    record.worktree = old.worktree ?? null;
    record.continuedFrom = old.id;
    record.costUsd += written.costUsd;
    if (written.call) this.#costs.own('summary', record, written.call);
    record.updatedAt = nowIso();
    this.#save();
    this.#publishSummary(record);

    this.#appendLinks(record.id, [old.id], 'Continued from');
    this.#appendLinks(old.id, [record.id], `Continued on ${backend === 'copilot' ? 'Copilot CLI' : BACKEND_NAMES[backend]} · ${record.model ?? 'default model'}`);
    if (written.error) {
      this.#hub.publish({
        type: 'notice',
        sessionId: record.id,
        level: 'warn',
        text: `No model could write the hand-off summary (${written.error}); howlness assembled it from the old session instead.`,
      });
    }

    const prompt = handoffPrompt({
      from: { id: old.id, title: sessionLabel(old), backend: oldBackend, model: old.model ?? null },
      to: { backend, model: record.model ?? null },
      summary: written.summary,
      summarisedBy: written.by,
    });
    await this.message(record.id, prompt, [], { from: 'app', sender: this.#senderOf(old) });
    return { session: this.summary(record), summarisedBy: written.by, summaryError: written.error };
  }

  /** The hand-off summary: a PI model writes it when one is available, else it is assembled without one. */
  async #writeHandoffSummary(
    source: HandoffSource,
    targetModel: string | null,
  ): Promise<{ summary: string; by: string | null; costUsd: number; error: string | null; call?: Parameters<CostRecorder['own']>[2] }> {
    const assembled = { summary: fallbackSummary(source), by: null, costUsd: 0 };
    if (!this.#models.runtime) await this.#models.whenReady().catch(() => undefined);
    if (!this.#models.runtime) return { ...assembled, error: null };
    const settings = this.#settings.get();
    const catalog: ModelInfo[] = [];
    for (const backend of PI_BACKENDS) {
      const listed = await this.#models.list().catch(() => [] as ModelInfo[]);
      catalog.push(...allowedCatalog(settings, backend, piModelsFor(listed, backend, this.#models.fake)));
    }
    const refs = [
      targetModel,
      source.backend !== 'copilot' ? source.model : null,
      ...PI_BACKENDS.map((backend) => backendDefaults(settings, backend).model),
      ...PI_BACKENDS.map((backend) => settings.lastUsed?.[backend]?.model ?? null),
      this.#models.defaultModelReference(catalog),
    ].filter((ref): ref is string => typeof ref === 'string' && Boolean(ref) && !ref.startsWith('copilot/'));
    const ref = refs.find((candidate) => !!this.#models.find(candidate) && allowsModel(settings, backendOfModel(candidate), candidate));
    if (!ref) return { ...assembled, error: null };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HANDOFF_SUMMARY_TIMEOUT_MS);
    try {
      const answer = await this.#models.completeText(this.#models.find(ref), {
        system: HANDOFF_SYSTEM,
        prompt: handoffMaterial(source),
        signal: controller.signal,
      });
      if (answer.costUsd > 0) this.#recordDailySpend({ usd: answer.costUsd }, backendOfModel(ref));
      return { summary: answer.text, by: ref, costUsd: answer.costUsd, error: null, call: { backend: backendOfModel(ref), model: ref, usage: answer.usage, ms: answer.ms, system: HANDOFF_SYSTEM, prompt: handoffMaterial(source) } };
    } catch (error) {
      const provider = backendOfModel(ref) === 'deepseek' ? 'deepseek' : 'openrouter';
      const reason = controller.signal.aborted
        ? 'it took too long'
        : friendlyProviderError(messageOf(error), provider === 'deepseek' ? deepSeekKey() : openRouterKey(), provider);
      return { ...assembled, error: reason };
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------- move a session to the other backend, in place ----------

  /** The backend new sessions start on unless the user explicitly picks another one in that very action. */
  activeBackend(): BackendId {
    return this.#settings.get().backend ?? 'openrouter';
  }

  /**
   * Moves this same session to the other backend: same id, transcript, plan, artifacts, cost and token totals, preset,
   * skills, mode, approvals and folder. Only the runtime it runs on changes, and its next turn runs on the target one.
   * A lead (the Workspace Master or a Change Master) moves the same way and stays the lead of its scope: it keeps
   * its kind, its preset and its instruction, and on Copilot gets the harness block for a lead and its tools over the
   * engine's MCP endpoint like any other session there. A review moves too, keeping its kind and review link.
   *
   * The target runtime knows nothing of the chat that happened on the other backend, while the user still sees all of
   * it, so the switch primes the next prompt with the transcript: the same `<previous_conversation>` recap a lost
   * Copilot resume gets, for Copilot (which also gets the harness instructions again, see `#prepareAndPrompt`) and for
   * PI (whose harness instructions come from the system prompt of the session it reopens, so only the chat travels).
   *
   * Both resume pointers are dropped on purpose: `copilotSessionId` and `piFile` each name a conversation of one
   * backend that would no longer match the chat the user sees here, so coming back later starts a fresh one and
   * recaps it, instead of silently resuming half of the thread.
   */
  async switchBackend(
    sessionId: string,
    input: { backend?: string | null; model?: string | null },
  ): Promise<BackendSwitchResult> {
    const backend = parseBackend(String(input.backend ?? ''));
    if (!backend) throw fail('Pick a backend: openrouter (PI), deepseek (PI) or copilot.', 400);
    if (isPiBackend(backend) && COPILOT_ONLY) throw fail(PI_UNAVAILABLE, 409);
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    if (record.parentId) throw fail('A sub-agent cannot move on its own: move the session that started it.', 409);
    if (record.hookRun) throw fail('The run of an agentic hook cannot move to another backend.', 409);
    if (record.sideOf) throw fail('A side chat cannot move to another backend: keep it as a session first.', 409);
    if (record.temporary) throw fail('A temporary session cannot move to another backend.', 409);
    if (record.cwd && !fs.existsSync(record.cwd)) {
      throw fail('The folder of this session is gone (its worktree was removed), so it cannot run on another backend.', 409);
    }
    if (!this.#scopes.get(record.scopeId)) throw fail('The workspace of this session is gone.', 409);
    const previousModel = record.model ?? null;
    const oldBackend: BackendId = record.backend ?? 'openrouter';
    if (backend === oldBackend) throw fail(`This session already runs on ${BACKEND_LABELS[backend]}.`, 409);
    const open = this.#live.get(sessionId);
    if (open?.running || open?.starting) {
      throw fail('Stop the running turn before moving this session to another backend.', 409);
    }
    const meta = open?.meta ?? this.#meta(record);
    if (meta.questions.some((question) => !question.answeredAt && !question.dismissedAt)
      || meta.secrets.some((request) => !request.answeredAt && !request.dismissedAt)
      || meta.approvals.some((approval) => !approval.decision)) {
      throw fail('Answer or dismiss the pending question or approval before moving this session to another backend.', 409);
    }

    // The target backend has to be able to take a session at all, with the same friendly reason create and hand-off give.
    if (backend === 'copilot') {
      if (!(await this.#copilot.ready())) {
        throw fail(this.#copilot.cachedStatus()?.error ?? 'GitHub Copilot CLI is not ready. Install and sign in to it, then check Settings.', 409);
      }
      // Its catalogue loads on first use: a user on OpenRouter may never have opened it.
      await this.#copilot.listModels().catch(() => []);
    } else {
      this.#assertKeyUsable(backend);
      if (!this.#models.runtime) await this.#models.whenReady().catch(() => undefined);
      if (!this.#models.runtime) throw fail(`The model runtime is not ready. Check the ${BACKEND_NAMES[backend]} key in Settings.`, 409);
    }

    // The model: the one asked for (checked against the target backend and its whitelist), else what that backend last
    // ran, else the Settings default, else its own default - resolved exactly as a session created on it resolves one.
    const settingsNow = this.#settings.get();
    const offered = await this.#catalogueOf(backend);
    let asked: string | null = null;
    if (input.model?.trim()) {
      try {
        asked = this.validChoices({ model: input.model.trim() }, backend).model ?? null;
      } catch (error) {
        throw fail(messageOf(error), 400);
      }
    }
    const remembered = settingsNow.lastUsed?.[backend];
    const ownDefaults = backendDefaults(settingsNow, backend);
    const picked = pickAllowedModel({
      settings: settingsNow,
      backend,
      catalog: offered.map((entry) => `${entry.provider}/${entry.id}`),
      wanted: asked ?? remembered?.model ?? ownDefaults.model ?? null,
      fallback: backend === 'copilot' ? this.#copilot.defaultModelReference() : this.#models.defaultModelReference(offered),
    });
    if (picked.coercedFrom) console.warn(`[session] ${coercionNote(backend, picked)}`);
    const found = backend === 'copilot' ? this.#copilot.findModel(picked.ref) : this.#models.find(picked.ref);
    if (!found) {
      const narrowed = offered.length > 0 && allowedModels(settingsNow, backend).length > 0;
      const name = BACKEND_NAMES[backend];
      throw fail(
        backend === 'copilot'
          ? (narrowed
            ? 'None of the models allowed for Copilot is installed. Check Settings → Models.'
            : 'No Copilot model is available. Check the Copilot CLI sign-in in Settings.')
          : (narrowed
            ? `None of the models allowed for ${name} is in the catalogue. Check Settings → Models.`
            : `No model is available. Add ${backend === 'openrouter' ? 'an OpenRouter' : 'a DeepSeek'} key in Settings.`),
        409,
      );
    }
    const model = found as unknown as { provider?: string; id?: string; contextWindow?: number; thinkingLevels?: string[] };
    const reference = `${model.provider ?? (backend === 'copilot' ? 'copilot' : '')}/${model.id ?? ''}`;

    // The context size does not carry over: Copilot counts tiers and PI counts tokens, so the target picks its own from
    // what it last ran and the Settings default, and the other backend's field is cleared.
    const preferred = contextOfSetting(ownDefaults.context, backend);
    let contextLimit: number | null = null;
    if (backend === 'copilot') {
      record.contextTier = preferred.contextTier ?? remembered?.contextTier ?? null;
    } else {
      try {
        contextLimit = usableContextLimit(model, preferred.contextLimit !== undefined ? preferred.contextLimit : remembered?.contextLimit);
      } catch (error) {
        throw fail(messageOf(error), 400);
      }
      record.contextTier = null;
    }
    const window = backend === 'copilot'
      ? model.contextWindow ?? null
      : (withContextLimit(model, contextLimit) as { contextWindow?: number } | null)?.contextWindow ?? null;

    // The old runtime is closed rather than kept: this id is about to run somewhere else.
    await this.#closeLive(sessionId);
    // What the old backend reported and can never report again is folded into the totals that stay with the session.
    this.#costs.closeCopilot(record);
    this.#refreshCredits(record);
    if (oldBackend === 'copilot') record.copilotCreditsBefore = record.credits ?? 0;

    // A conversation of the other backend does not match this chat any more, in either direction: start fresh, recap.
    record.copilotSessionId = null;
    record.copilotGreeted = false;
    record.copilotRecap = true;
    record.copilotRecapReason = 'switch';
    record.piFile = null;
    record.piRecap = true;

    record.backend = backend;
    record.model = reference;
    record.thinking = clampThinking(record.thinking, model);
    record.contextLimit = contextLimit;
    record.contextWindow = window;
    // Copilot's own choices are read from the CLI when the session opens again; PI has none.
    record.contextOptions = [];
    // A pick waiting for the next turn belonged to the backend it was picked on.
    record.pendingModel = null;
    record.pendingConfig = null;
    record.pendingSince = null;
    record.updatedAt = nowIso();
    // The target backend's last used model, effort and context are this one's now, like any session it starts.
    this.#remember(record);
    this.#save();
    this.#appendNote(record.id, `Switched from ${BACKEND_LABELS[oldBackend]} to ${BACKEND_LABELS[backend]} · ${reference}`);
    this.#setContext(record, record.contextTokens ?? 0, window);
    this.#publishSummary(record);
    return { session: this.summary(record), model: reference, previous: { backend: oldBackend, model: previousModel } };
  }

  /** A line in the thread about the session itself rather than its work: the app moving it to another backend. */
  #appendNote(sessionId: string, text: string): void {
    const item: TimelineItem = { kind: 'note', id: timelineItemId('nt'), at: nowIso(), text };
    this.#timeline.append(sessionId, item);
    this.#hub.publish({ type: 'timeline.item', sessionId, item });
  }

  /**
   * Records, in the thread and for whoever is watching it, that a setting of the session changed. Only a deliberate
   * Apply now is kept — the pill that stops a running turn so the picks take effect — because that is the one
   * setting change that altered what the running work was told to do. A pick made while a turn runs, or while the
   * session is idle, lives in `pendingConfig` and the summary, where the marks on the pickers read it; putting it in
   * the transcript as well filled the thread of a session where nothing happened with lines about it.
   */
  #appendConfig(sessionId: string, changes: ConfigChange[], reason: 'apply-now'): void {
    if (changes.length === 0) return;
    this.#timeline.append(sessionId, { kind: 'config', id: timelineItemId('cf'), at: nowIso(), changes, reason });
    this.#hub.publish({ type: 'config', sessionId, changes, reason });
  }

  #appendLinks(sessionId: string, sessionIds: string[], note: string): void {
    this.#timeline.append(sessionId, { kind: 'links', id: timelineItemId('l'), at: nowIso(), sessionIds, note });
    this.#hub.publish({ type: 'links', sessionId, sessionIds, note });
  }

  // ---------- message queue ----------

  /** The messages waiting for the turn to end, in the user's order. */
  queued(sessionId: string): QueuedMessage[] {
    return this.#metaOf(sessionId).meta.queue;
  }

  #enqueue(
    live: LiveSession,
    text: string,
    attachments: AttachmentRef[],
    from?: MessageOrigin,
    quotes?: SentQuote[],
    sender?: MessageSender,
    clientId?: string,
    steering = false,
  ): QueuedMessage {
    const item: QueuedMessage = {
      id: shortId('qm'),
      text,
      createdAt: nowIso(),
      attachments: attachments.length ? attachments : undefined,
      quotes: quotes?.length ? quotes : undefined,
      from: from ?? null,
      sender: sender ?? null,
      clientId,
      steering: steering || undefined,
    };
    if (steering) this.#queueSteering(live.meta, item);
    else live.meta.queue.push(item);
    this.#saveMeta(live.record, live.meta);
    this.#publishQueue(live);
    this.#publishSummary(live.record);
    return item;
  }

  /** Mid-task messages lead the queue, in the order they were sent: a turn that ends first sends them next. */
  #queueSteering(meta: SessionMeta, item: QueuedMessage): void {
    const rest = meta.queue.filter((entry) => entry.id !== item.id);
    meta.queue = [...rest.filter((entry) => entry.steering), item, ...rest.filter((entry) => !entry.steering)];
  }

  #metaOf(sessionId: string): { record: SessionRecord; meta: SessionMeta; live?: LiveSession } {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    const live = this.#live.get(sessionId);
    return { record, meta: live?.meta ?? this.#meta(record), live };
  }

  editQueued(sessionId: string, itemId: string, text: string): QueuedMessage[] {
    const { record, meta, live } = this.#metaOf(sessionId);
    const item = meta.queue.find((entry) => entry.id === itemId);
    if (!item) throw fail('that message is not in the queue', 404);
    const value = String(text ?? '').trim();
    if (!value) throw fail('a queued message cannot be empty');
    this.#takeBackSteer(live, itemId);
    item.text = value;
    this.#saveMeta(record, meta);
    if (live && item.steering) void this.#deliverSteers(live);
    this.#publishQueueFor(record, meta, live?.steering ?? []);
    this.#publishSummary(record);
    return meta.queue;
  }

  removeQueued(sessionId: string, itemId: string): QueuedMessage[] {
    const { record, meta, live } = this.#metaOf(sessionId);
    const next = meta.queue.filter((entry) => entry.id !== itemId);
    if (next.length === meta.queue.length) throw fail('that message is not in the queue', 404);
    this.#takeBackSteer(live, itemId);
    meta.queue = next;
    this.#saveMeta(record, meta);
    this.#publishQueueFor(record, meta, live?.steering ?? []);
    this.#publishSummary(record);
    return meta.queue;
  }

  reorderQueue(sessionId: string, ids: string[]): QueuedMessage[] {
    const { record, meta, live } = this.#metaOf(sessionId);
    if (!Array.isArray(ids)) throw fail('ids must be a list of queued message ids');
    const named = [...new Set(ids)]
      .map((id) => meta.queue.find((entry) => entry.id === id))
      .filter(Boolean) as QueuedMessage[];
    meta.queue = [...named, ...meta.queue.filter((entry) => !named.includes(entry))];
    this.#saveMeta(record, meta);
    this.#publishQueueFor(record, meta, live?.steering ?? []);
    return meta.queue;
  }

  /** Sends one queued message right away, ahead of the queue and of the turn. */
  async sendQueuedNow(sessionId: string, itemId: string): Promise<void> {
    const { record, meta, live } = this.#metaOf(sessionId);
    const item = meta.queue.find((entry) => entry.id === itemId);
    if (!item) throw fail('that message is not in the queue', 404);
    this.#takeBackSteer(live, itemId);
    meta.queue = meta.queue.filter((entry) => entry.id !== itemId);
    this.#saveMeta(record, meta);
    this.#publishQueueFor(record, meta, live?.steering ?? []);
    // Hold the queue so a drain scheduled by the turn we are about to end
    // cannot send a different item first.
    if (live) live.holdQueue = true;
    try {
      await this.message(sessionId, item.text, item.attachments ?? [], {
        mode: 'now',
        from: item.from ?? undefined,
        quotes: item.quotes,
        sender: item.sender ?? undefined,
      });
    } finally {
      if (live) live.holdQueue = false;
    }
  }

  /**
   * Steers one queued message into the running turn: it joins the turn without stopping it (PI delivers it after the
   * current tool calls) and leaves the queue when the agent has read it. When no turn is running any more it simply starts the next one.
   * Copilot sessions cannot steer (ACP has no mid-turn injection): they use `sendQueuedNow`.
   */
  async steerQueued(sessionId: string, itemId: string): Promise<void> {
    const { record, meta, live } = this.#metaOf(sessionId);
    const item = meta.queue.find((entry) => entry.id === itemId);
    if (!item) throw fail('that message is not in the queue', 404);
    if (record.backend === 'copilot') {
      throw fail('The Copilot CLI backend cannot take steering text mid-turn. Use Send now, which interrupts the turn.', 409);
    }
    if (live?.running || live?.starting) {
      if (item.steering) return;
      item.steering = true;
      this.#queueSteering(meta, item);
      this.#saveMeta(record, meta);
      this.#publishQueue(live);
      void this.#deliverSteers(live);
      return;
    }
    meta.queue = meta.queue.filter((entry) => entry.id !== itemId);
    this.#saveMeta(record, meta);
    this.#publishQueueFor(record, meta, live?.steering ?? []);
    this.#publishSummary(record);
    try {
      await this.message(sessionId, item.text, item.attachments ?? [], {
        mode: 'steer',
        from: item.from ?? undefined,
        quotes: item.quotes,
        sender: item.sender ?? undefined,
      });
    } catch (error) {
      // Put it back where it was, so a failed steer never loses the user's message.
      const current = this.#metaOf(sessionId);
      if (!current.meta.queue.some((entry) => entry.id === item.id)) {
        current.meta.queue.unshift(item);
        this.#saveMeta(record, current.meta);
        this.#publishQueueFor(record, current.meta, current.live?.steering ?? []);
        this.#publishSummary(record);
      }
      throw error;
    }
  }

  #publishQueue(live: LiveSession): void {
    this.#publishQueueFor(live.record, live.meta, live.steering);
  }

  #publishQueueFor(record: SessionRecord, meta: SessionMeta, steering: string[]): void {
    this.#hub.publish({ type: 'queue', sessionId: record.id, steering, items: meta.queue });
    this.#refreshContacts();
  }

  /** Sends the next queued message once a turn has ended on its own. */
  async #drainQueue(live: LiveSession): Promise<void> {
    if (live.running || live.starting || live.holdQueue) return;
    const reminder = live.planReminders?.shift();
    if (reminder) {
      try {
        const started = await this.#startRun(live, reminder, [], 'internal', undefined, undefined, undefined, false, undefined, true);
        started.settled.catch((error) => this.#failRun(live, error));
      } catch (error) {
        this.#failRun(live, error);
      }
      return;
    }
    if (live.meta.inbox.length) {
      const delivery = await this.#deliverInbox(live.record);
      if (delivery !== 'queued' || live.running || live.starting || live.holdQueue || live.record.stoppedBy) return;
    }
    const next = live.meta.queue.shift();
    if (!next) return;
    this.#saveMeta(live.record, live.meta);
    this.#publishQueue(live);
    this.#publishSummary(live.record);
    live.queuedMs = Math.max(0, Date.now() - Date.parse(next.createdAt));
    try {
      const started = await this.#startRun(live, next.text, next.attachments ?? [], next.from ?? undefined, next.quotes, undefined, next.sender ?? undefined, false, next.clientId);
      started.settled.catch((error) => this.#failRun(live, error));
    } catch (error) {
      this.#failRun(live, error);
    }
  }

  // ---------- the visible plan: goal and todos ----------

  planOf(sessionId: string): SessionPlan {
    return this.#metaOf(sessionId).meta.plan;
  }

  /** Sets or redefines the goal; an empty objective clears it. */
  setGoal(
    sessionId: string,
    input: { objective?: string; doneWhen?: string; status?: GoalStatus; note?: string; title?: string },
  ): { plan: SessionPlan; text: string } {
    const { record, meta } = this.#metaOf(sessionId);
    const before = meta.plan;
    const previous = meta.plan.goal;
    const goal = applyGoal(previous, input);
    meta.plan = { ...meta.plan, goal };
    // A goal set again with the same words is not a change: no plan event, no session summary, no disk write.
    const changed = !samePlan(before, meta.plan);
    if (changed) this.#saveMeta(record, meta);
    // The session is named after what it is doing, unless the user chose its name themselves.
    const name = goal ? shortTitle(input.title?.trim() || goal.objective) : '';
    if (name && !record.openspec?.stage && !record.titleEdited && !leadRole(record) && record.title !== name) {
      record.title = name;
      record.updatedAt = nowIso();
      this.#save();
      this.#publishSummary(record);
    }
    this.#planWatch(sessionId).goalSet(previous, goal);
    this.#planWritten(sessionId);
    if (changed) this.#publishPlan(record, meta.plan);
    const stale = staleTodoNote(previous, goal, meta.plan.todos);
    return { plan: meta.plan, text: `${goal ? 'Goal set.' : 'Goal cleared.'}${stale ? ` ${stale}` : ''}` };
  }

  /**
   * Summarizes the conversation now, at the user's request, so the model carries less of it. The thread on screen keeps
   * every message. Never during a turn: PI would stop it, and the CLI cannot take a second prompt.
   */
  async compact(sessionId: string): Promise<{ contextTokens: number }> {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    const open = this.#live.get(sessionId);
    if (open?.running || open?.starting) throw fail('Wait for the running turn to end, or stop it, before compacting.', 409);
    if (this.#compacting.has(sessionId)) throw fail('This session is already being compacted.', 409);
    if (!this.#timeline.list(sessionId).some((item) => item.kind === 'assistant')) throw fail('There is nothing to compact yet.', 409);
    if (record.cwd && !fs.existsSync(record.cwd)) throw fail('The folder of this session is gone, so it cannot be compacted.', 409);
    const work = this.#ensureLive(record).then((live) => (live.copilot ? this.#compactCopilot(live) : this.#compactPi(live)));
    this.#compacting.set(sessionId, work);
    try {
      await work;
    } finally {
      this.#compacting.delete(sessionId);
    }
    return { contextTokens: record.contextTokens ?? 0 };
  }

  /** PI reports the end of a compaction as an event, which counts it and puts it in the thread. */
  async #compactPi(live: LiveSession): Promise<void> {
    if (!live.session) throw fail('the PI session is not open', 409);
    await live.session.waitForIdle().catch(() => undefined);
    try {
      await live.session.compact();
    } catch (error) {
      const message = messageOf(error);
      if (/already compacted|nothing to compact/i.test(message)) throw fail('There is nothing more to compact: the conversation is already short.', 409);
      throw fail(`The session could not be compacted: ${message}`, 502);
    }
  }

  /** The CLI compacts through its own /compact command; what it answers is about the command, not part of the thread. */
  async #compactCopilot(live: LiveSession): Promise<void> {
    const { record } = live;
    this.#watchDailyCredits(record);
    live.compactReply = '';
    try {
      const result = await live.copilot!.prompt('/compact');
      if (result.stopReason === 'cancelled') throw new Error('it was stopped.');
      // The CLI answers a failure as text, in a turn that ends normally.
      const failed = /^\s*Failed to run \/compact:\s*(?:Error:\s*)?([\s\S]*)/.exec(live.compactReply);
      if (failed) throw new Error(failed[1]!.trim());
    } catch (error) {
      const message = messageOf(error);
      if (/nothing to compact/i.test(message)) throw fail('There is nothing more to compact: the conversation is already short.', 409);
      throw fail(`The session could not be compacted: ${message}`, 502);
    } finally {
      live.compactReply = undefined;
      this.#refreshCredits(record);
    }
    // The summary replaces the first prompt, so the instructions go again with the next one.
    record.copilotGreeted = false;
    live.lastContext = undefined;
    live.lastWorkspace = undefined;
    live.lastApprovals = undefined;
    this.#compacted(record, 'manual');
    this.#publishSummary(record);
  }

  /** Counts a compaction that worked and marks it in the thread. */
  #compacted(record: SessionRecord, reason: string): void {
    record.compactions = (record.compactions ?? 0) + 1;
    // The summary may have dropped a persistent skill's instructions: the next prompt repeats them.
    record.skillsReinject = true;
    this.#save();
    record.trimmedThrough = undefined;
    this.#restoreSkillsMidTurn(record);
    this.#hub.publish({ type: 'compaction', sessionId: record.id, phase: 'end', reason });
    this.#timeline.append(record.id, { kind: 'compaction', id: timelineItemId('c'), at: nowIso() });
  }

  /**
   * Cuts a PI session back to just before one of the prompts the user wrote: the thread loses that prompt and
   * everything after it, and the model's own history moves to the same point (PI keeps the abandoned branch in its
   * file, so nothing there is destroyed). The caller then sends the edited prompt as a new message. The files the
   * agent changed are not touched.
   */
  async rewind(sessionId: string, itemId: string): Promise<{ removed: number }> {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    const running = this.#live.get(sessionId);
    if (running?.running || running?.starting) throw fail('Stop the running turn before rewinding.', 409);
    const { meta } = this.#metaOf(sessionId);
    if (meta.questions.some((question) => !question.answeredAt && !question.dismissedAt)
      || meta.secrets.some((request) => !request.answeredAt && !request.dismissedAt)
      || meta.approvals.some((approval) => !approval.decision)) {
      throw fail('Answer or dismiss the pending question or approval before rewinding.', 409);
    }
    const items = this.#timeline.list(sessionId);
    const index = items.findIndex((item) => item.id === itemId);
    const target = items[index];
    if (!target || target.kind !== 'user' || target.from) throw fail('Only a prompt you wrote can be rewound to.', 400);
    if (record.backend === 'copilot') return this.#rewindCopilot(record, itemId);
    const live = await this.#ensureLive(record);
    if (!live.session) throw fail('the PI session is not open', 409);
    // A fresh context (Smart compact) left the earlier prompts out of the model's history: they cannot be rewound to.
    // The rewound part can hold the prompt that carried the skills' text.
    record.skillsReinject = true;
    const rolledAt = items.reduce((at, item, position) => (item.kind === 'compaction' && item.rollover ? position : at), -1);
    if (index < rolledAt) throw fail("This prompt is from before the context was refreshed, so it is not in the model's history and the session cannot be rewound to it.", 409);
    // Which of the model's prompts this is: the same text can be sent twice, so the nth sender of it is the nth match.
    const same = items.slice(rolledAt + 1, index + 1).filter((item) => item.kind === 'user' && !item.from && item.text === target.text).length;
    // The first prompt after a fresh context starts with a recap of the chat, which quotes older prompts: it is matched by its own text.
    const ownText = (text: string) => text.replace(/^<previous_conversation>[\s\S]*?<\/previous_conversation>\s*/, '');
    const candidates = live.session.getUserMessagesForForking().filter((entry) => ownText(entry.text).includes(target.text));
    const entry = candidates[same - 1];
    if (!entry) throw fail("This prompt is not in the model's history any more (it was compacted away), so the session cannot be rewound to it.", 409);
    const result = await live.session.navigateTree(entry.entryId, { summarize: false });
    if (result.cancelled) throw fail('The model history could not be rewound.', 409);
    const removed = this.#timeline.truncateAt(sessionId, itemId);
    live.lastText = '';
    record.updatedAt = nowIso();
    this.#save();
    this.#publishSummary(record);
    this.#hub.publish({ type: 'rewound', sessionId, itemId });
    return { removed };
  }

  /**
   * Rewinds a Copilot session. The CLI has no way to cut its history over ACP, so the thread is cut and the next prompt
   * starts a fresh CLI conversation that carries the chat up to that point as a recap (the same path a lost resume
   * takes). The old CLI conversation is closed, not deleted: its credits still count for the session.
   */
  async #rewindCopilot(record: SessionRecord, itemId: string): Promise<{ removed: number }> {
    const live = this.#live.get(record.id);
    if (live) {
      this.#live.delete(record.id);
      live.unsubscribe();
      if (live.copilot) await this.#copilot.closeSession(live.copilot.id).catch(() => undefined);
    }
    this.#costs.closeCopilot(record);
    this.#refreshCredits(record);
    record.copilotCreditsBefore = record.credits ?? 0;
    record.copilotSessionId = null;
    record.copilotGreeted = false;
    record.copilotRecap = true;
    record.copilotRecapReason = 'rewound';
    record.copilotRewound = true;
    const removed = this.#timeline.truncateAt(record.id, itemId);
    record.updatedAt = nowIso();
    this.#save();
    this.#publishSummary(record);
    this.#hub.publish({ type: 'rewound', sessionId: record.id, itemId });
    return { removed };
  }

  /** Replaces the todo list; the agent rewrites it as the work moves. */
  writeTodos(
    sessionId: string,
    todos: Array<{ content: string; status?: TodoStatus }>,
    notes?: string,
  ): { plan: SessionPlan; text: string } {
    const { record, meta } = this.#metaOf(sessionId);
    const next = withNotes({ ...meta.plan, todos: applyTodos(meta.plan.todos, todos) }, notes);
    const changed = !samePlan(meta.plan, next);
    if (changed) {
      meta.plan = next;
      this.#saveMeta(record, meta);
    }
    this.#planWatch(sessionId).todosWritten();
    this.#planWritten(sessionId);
    if (changed) this.#publishPlan(record, meta.plan);
    return { plan: meta.plan, text: 'Todo list updated.' };
  }

  /**
   * Marks one step of the todo list as it is worked on: the tick the agent makes between tool calls instead of
   * re-sending up to twenty steps. Throws with the list named when the step is not there.
   */
  tickTodo(
    sessionId: string,
    input: { step?: unknown; content?: unknown; status?: unknown; notes?: string },
  ): { plan: SessionPlan; text: string } {
    const { record, meta } = this.#metaOf(sessionId);
    const ticked = applyTodoTick(meta.plan.todos, input);
    if ('error' in ticked) throw new Error(ticked.error);
    const next = withNotes({ ...meta.plan, todos: ticked.todos }, input.notes);
    const changed = !samePlan(meta.plan, next);
    if (changed) {
      meta.plan = next;
      this.#saveMeta(record, meta);
    }
    this.#planWatch(sessionId).todosWritten();
    this.#planWritten(sessionId);
    if (changed) this.#publishPlan(record, meta.plan);
    return { plan: meta.plan, text: 'Todo step updated.' };
  }

  // ---------- artifacts: what sessions published for the user, one collection per repo/folder ----------

  /** The repo collection (`repo-artifacts.ts`) the artifact routes and the Copilot MCP endpoint use. */
  get artifactStore(): RepoArtifactStore {
    return this.#artifacts;
  }

  /** Whether a session exists (still listed, archived or not): an artifact of a removed one is an orphan. */
  hasSession(sessionId: string): boolean {
    return this.#records.has(sessionId);
  }

  /**
   * Moves the per-session artifacts PI sessions kept before the repo collection into it, once per scope: the stored
   * text and a referenced file become copies, owned by their session, and the session meta forgets them.
   */
  migrateArtifacts(scopeId: string): void {
    if (this.#artifactsMigrated.has(scopeId)) return;
    this.#artifactsMigrated.add(scopeId);
    for (const record of this.#records.values()) {
      if (record.scopeId === scopeId) this.#meta(record);
    }
  }

  #migrateLegacyArtifacts(record: SessionRecord, meta: SessionMeta): void {
    if (!meta.artifacts.length) return;
    for (const legacy of [...meta.artifacts].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      try {
        const file = artifactFile(legacy, { store: paths.sessionArtifacts(record.id), cwd: record.cwd });
        if (!fs.existsSync(file)) continue;
        this.#artifacts.publish(
          record.scopeId,
          { title: legacy.title, summary: legacy.summary ?? undefined, sourceFile: file, filename: path.basename(file) },
          { by: 'ai', sessionId: record.id, sessionTitle: sessionLabel(record) },
        );
      } catch (error) {
        console.error(`[session] could not migrate artifact ${legacy.id} of ${record.id}: ${String(error)}`);
      }
    }
    meta.artifacts = [];
    this.#saveMeta(record, meta);
    fs.rmSync(paths.sessionArtifacts(record.id), { recursive: true, force: true });
  }

  /** The artifact tools of one session, as PI's bridge and the Copilot MCP endpoint run them. */
  artifactTools(sessionId: string): ArtifactToolHost {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('there is no session with this id', 404);
    return {
      publish: (input) => this.publishArtifact(record.id, input),
      list: () => this.artifactListText(record.scopeId),
      read: ({ id, offset, maxChars }) => this.artifactText(record.scopeId, id, offset, maxChars),
    };
  }

  /**
   * What a Copilot session reaches over the engine's MCP endpoint: its artifact tools and the session and OpenSpec tools
   * PI sessions get as custom tools (the CLI has none of howlness's own). Blocking or UI-bound tools stay out: the CLI
   * has its own questions, and waiting for a session would hold the request open. Its built-in sub-agent tools are off
   * (see CopilotHost) and `task` here starts a howlness child session instead (ADR-0085).
   */
  copilotMcpTools(sessionId: string): McpToolHost {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('there is no session with this id', 404);
    const cards = askCardsAllowed(record.mode);
    const shell = !presetToolDenial(this.#presetFor(record), 'bash');
    const excluded = new Set(this.#presetFor(record).excludeTools ?? []);
    // A preset with a tool list delegates only when it lists task, as for PI.
    const listed = this.#presetFor(record).tools;
    if (listed?.length && !listed.includes('task')) {
      excluded.add('task');
      excluded.add('run_checks');
    }
    const own = createCustomTools(this.#toolHost(record)).filter((tool) => COPILOT_MCP_TOOLS.has(tool.name)
      && !excluded.has(tool.name)
      && (cards || !ASK_CARD_TOOLS.has(tool.name)) && (shell || !BACKGROUND_TOOLS.includes(tool.name))
      && !(record.sideOf && SIDE_CHAT_BLOCKED.has(tool.name)));
    const ui = this.#copilotUiTools(record);
    const coordination: McpToolHost = {
      tools: () => [...own, ...ui].map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.parameters as unknown as Record<string, unknown>,
      })),
      call: async (name, args, signal) => {
        const tool = [...own, ...ui].find((item) => item.name === name);
        if (!tool) throw new Error(`Unknown tool: ${name}`);
        if (name === 'start_command') await this.#gateCopilotStart(sessionId, args);
        let result: Awaited<ReturnType<typeof tool.execute>>;
        if (name === 'task' || name === 'run_checks') {
          // A task call waits for its sub-agent (a checks run for its checks): a Stop of this session, or the CLI
          // dropping the request, ends it.
          const live = this.#live.get(sessionId);
          const calls = live ? (live.taskCalls ??= new Set()) : new Set<AbortController>();
          const controller = new AbortController();
          const stop = () => controller.abort();
          if (signal?.aborted) stop();
          else signal?.addEventListener('abort', stop, { once: true });
          calls.add(controller);
          try {
            result = await tool.execute(shortId('mcp'), args as never, controller.signal, undefined, undefined as never);
          } finally {
            calls.delete(controller);
            signal?.removeEventListener('abort', stop);
          }
        } else {
          result = await tool.execute(shortId('mcp'), args as never, signal, undefined, undefined as never);
        }
        if (UI_TOOLS.has(name)) {
          // The browser's own results: no envelope (as for PI), and the screenshots travel as image blocks.
          const text = result.content.map((block) => (block.type === 'text' ? block.text : '')).filter(Boolean).join('\n');
          return { text, images: imageBlocks(result.content), isError: (result as { isError?: boolean }).isError === true };
        }
        const text = result.content.map((block) => (block.type === 'text' ? block.text : '')).filter(Boolean).join('\n');
        // The plan reminder rides on the answer of a tool that is not a plan tool: no extra turn.
        // The CLI compacted during this turn: the skills come back with the first of our own results, outside the envelope.
        const restored = record.skillsReinject && this.#live.get(sessionId)?.running ? this.#skillsText(record) : '';
        const footer = (this.#planFooter(sessionId, name) ?? '') + (restored ? `\n\n${restored}` : '');
        // Outside text (a page, another session's words) arrives in the same envelope PI sessions get.
        const live = this.#live.get(sessionId);
        if (!live || !resultIsUntrusted(name)) return text + footer;
        const source = sourceOf(name, (args ?? {}) as Record<string, unknown>);
        this.#markUntrusted(live, source);
        return wrapUntrusted(text, source, nonceFor(live.runId ?? '')) + footer;
      },
    };
   return record.sideOf ? coordination : combineMcpTools(artifactMcpTools(this.artifactTools(sessionId)), coordination, this.#gatewayMcpTools(record));
  }

  /** The MCP servers this session reaches on demand (ADR-0061): the CLI's large ones and the user's own set to deferred. */
  #gatewayServers(record: SessionRecord): GatewayServer[] {
    if (record.sideOf) return [];
    const off = new Set(scopeCopilotOff('mcp', record.scopeId).map((name) => name.toLowerCase()));
    const own = copilotGatewayServers(record.cwd, record.mcp ?? [], record.scopeId);
    const cli = (this.#copilot.gateway?.().launchedCli() ?? []).filter((server) => !off.has(server.name.toLowerCase()) && !own.some((item) => item.name === server.name));
    return [...own, ...cli];
  }

  /**
   * `mcp_find_tools` and `mcp_call_tool`: the agent searches the on-demand servers for the tools it needs and calls
   * one. Each call is judged as the server's own tool (`<server>-<tool>`): policy, workspace switches, disabled
   * tools, hooks and the approval card, as for a server the CLI loads itself.
   */
  #gatewayMcpTools(record: SessionRecord): McpToolHost {
    const servers = this.#gatewayServers(record);
    const gateway = this.#copilot.gateway?.();
    if (!servers.length || !gateway) return { tools: () => [], call: async (name) => { throw new Error(`Unknown tool: ${name}`); } };
    const named = servers.map((server) => {
      const cached = gateway.cachedTools(server);
      return cached ? `${server.name} (${visibleTools(server, cached).length} tools)` : server.name;
    }).join(', ');
    const serverOf = (name: unknown): GatewayServer => {
      const server = servers.find((item) => item.name.toLowerCase() === String(name ?? '').trim().toLowerCase());
      if (!server) throw new Error(`no MCP server "${String(name ?? '')}" is loaded on demand here; these are: ${servers.map((item) => item.name).join(', ')}`);
      return server;
    };
    return {
      tools: () => [
        {
          name: 'mcp_find_tools',
          description: `Search the tools of MCP servers loaded on demand: ${named}. Their tools are not in your tool list; `
            + 'use this first whenever a task needs one of these servers (Jira, Confluence, a cluster, ...). Describe what you want to do in `query` '
            + '(and optionally pick a `server`); you get the matching tools with their input schemas. Then run one with mcp_call_tool. '
            + 'With only `server`, it lists all of that server\'s tool names.',
          inputSchema: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'What you want to do, in a few words (e.g. "get jira issue comments").' },
              server: { type: 'string', description: 'Only search this server.' },
              limit: { type: 'number', description: 'How many tools to return with schemas (default 8, at most 25).' },
            },
          },
        },
        {
          name: 'mcp_call_tool',
          description: `Run a tool of an MCP server loaded on demand (${servers.map((server) => server.name).join(', ')}). `
            + 'Find the tool and its input schema with mcp_find_tools first.',
          inputSchema: {
            type: 'object',
            properties: {
              server: { type: 'string', description: 'The server, as mcp_find_tools named it.' },
              tool: { type: 'string', description: 'The tool name, as mcp_find_tools named it.' },
              arguments: { type: 'object', description: 'The tool\'s arguments, matching its input schema.' },
            },
            required: ['server', 'tool'],
          },
        },
      ],
      call: async (name, args, signal) => {
        const input = (args ?? {}) as Record<string, unknown>;
        if (name === 'mcp_find_tools') {
          const scope = input.server ? [serverOf(input.server)] : servers;
          const lists = await Promise.allSettled(scope.map(async (server) => ({ server, tools: await gateway.tools(server) })));
          const failed = lists.flatMap((entry, index) => (entry.status === 'rejected' ? [`${scope[index]!.name}: ${messageOf(entry.reason)}`] : []));
          const entries = lists.flatMap((entry) => (entry.status === 'fulfilled' ? entry.value.tools.map((tool) => ({ server: entry.value.server.name, tool })) : []));
          const query = typeof input.query === 'string' ? input.query.trim() : '';
          const notes = failed.length ? `\n\nNot reachable: ${failed.join('; ')}` : '';
          if (!query) {
            const lines = entries.map((entry) => `- ${entry.server} / ${entry.tool.name}: ${oneLine(entry.tool.description.split(/(?<=\.)\s/)[0] ?? '', 140)}`);
            return `${lines.join('\n') || 'No tools.'}\n\nCall mcp_find_tools with a query to get the input schemas.${notes}`;
          }
          const limit = Math.max(1, Math.min(25, Number(input.limit) || 8));
          const hits = searchTools(entries, query, limit);
          if (!hits.length) return `No tool matches "${query}". Try other words, or call mcp_find_tools with only a server to list its tools.${notes}`;
          return hits.map((entry) => `## ${entry.server} / ${entry.tool.name}\n${entry.tool.description.trim()}\nInput schema: ${JSON.stringify(entry.tool.inputSchema)}`).join('\n\n') + notes;
        }
        if (name !== 'mcp_call_tool') throw new Error(`Unknown tool: ${name}`);
        const server = serverOf(input.server);
        const tool = String(input.tool ?? '').trim();
        const known = await gateway.tools(server);
        if (!known.some((item) => item.name === tool)) {
          throw new Error(`${server.name} has no tool "${tool}". Find it with mcp_find_tools.`);
        }
        const toolArgs = input.arguments && typeof input.arguments === 'object' && !Array.isArray(input.arguments) ? input.arguments as Record<string, unknown> : {};
        const live = this.#live.get(record.id);
        if (!live?.running || live.stopBy) throw new Error('MCP tools can only be called during a turn.');
        const run = live.runId;
        const told: ToldRefusal = { reason: null };
        const answer = await this.#copilotToolApproval(live, {
          sessionId: record.id,
          toolCall: { toolCallId: shortId('mcp'), name: `${server.name}-${tool}`, title: `${server.name}-${tool}`, kind: 'other', rawInput: toolArgs },
          options: [],
        }, null, told);
        if (live.runId !== run || live.stopBy) throw new Error('the turn this call belonged to has ended, so it did not run.');
        if (answer === 'deny') throw new Error(refusedInBand('call', told));
        return gateway.call(server, tool, toolArgs, signal);
      },
    };
  }

  /**
   * The gate of `start_command` where it runs. The CLI normally asks before it calls the tool, and that answer counts
   * once, for that exact command. When it did not ask (a tool the user trusts in the CLI itself) or asked without
   * showing the command, the policy, the hooks and the user decide here, as for any shell command.
   */
  async #gateCopilotStart(sessionId: string, args: Record<string, unknown>): Promise<void> {
    const live = this.#live.get(sessionId);
    if (!live?.running || live.stopBy) throw new Error('commands can only be started during a turn.');
    const command = String(args.command ?? '').trim();
    if (!command) return;
    const approved = live.approvedStarts?.indexOf(command) ?? -1;
    if (approved >= 0) {
      live.approvedStarts!.splice(approved, 1);
      return;
    }
    const run = live.runId;
    const told: ToldRefusal = { reason: null };
    const answer = await this.#copilotToolApproval(live, {
      sessionId,
      toolCall: { toolCallId: shortId('mcp'), name: `${MCP_SERVER_NAME}-start_command`, title: command, kind: 'execute', rawInput: args },
      options: [],
    }, null, told);
    if (live.runId !== run || live.stopBy) throw new Error('the turn this command belonged to has ended, so it did not run.');
    if (answer === 'deny') throw new Error(refusedInBand('command', told));
  }

  /** The engine's MCP endpoint for this session (artifact, session and OpenSpec tools), once the engine listens. */
  #howlnessMcp(record: SessionRecord): Array<Record<string, unknown>> {
    const base = this.#engineUrl();
    if (!base) return [];
    return [{
      type: 'http',
      name: MCP_SERVER_NAME,
      url: `${base}/mcp/${record.id}`,
      headers: [{ name: 'Authorization', value: `Bearer ${this.#artifacts.sessionToken(record.id)}` }],
    }];
  }

  /** What a session published, newest first. */
  artifactsOf(sessionId: string): RepoArtifact[] {
    const { record } = this.#metaOf(sessionId);
    this.migrateArtifacts(record.scopeId);
    return this.#artifacts.list(record.scopeId).artifacts.filter((item) => item.sessionId === sessionId);
  }

  /** Where a session may copy a file from: its folder, the app's scratch folder and (Copilot) its own state folder. */
  #artifactRoots(record: SessionRecord): string[] {
    const roots = [record.cwd, paths.scratch()];
    if (record.copilotSessionId) roots.push(path.join(copilotHome(), 'session-state', record.copilotSessionId));
    return roots;
  }

  /** A file a session names to publish, confined to its roots; null when outside them or missing. */
  #artifactSource(record: SessionRecord, wanted: string): string | null {
    for (const root of this.#artifactRoots(record)) {
      try {
        const file = safeJoin(root, wanted);
        if (file !== path.resolve(root) && fs.statSync(file).isFile()) return file;
      } catch {
        // Outside this root, or not there.
      }
    }
    return null;
  }

  /**
   * Publishes text, or copies a file, into the repo's artifact collection, or updates the artifact it names. The
   * text is the tool result; a refusal says why and changes nothing.
   */
  publishArtifact(
    sessionId: string,
    input: { id?: string; title?: string; summary?: string; content?: string; filename?: string; path?: string; etag?: string; open?: boolean },
  ): { text: string; artifact?: RepoArtifact } {
    const { record } = this.#metaOf(sessionId);
    this.migrateArtifacts(record.scopeId);
    const hasPath = typeof input.path === 'string' && input.path.trim().length > 0;
    const hasContent = typeof input.content === 'string';
    if (!hasPath && !hasContent && typeof input.id === 'string' && input.id.trim() && input.open === true) {
      try {
        const artifact = this.#artifacts.openInPanel(record.scopeId, input.id.trim().replace(/^howlness:artifact\//, ''));
        return {
          text: `Opened "${artifact.title}" (id ${artifact.id}) in the right-side panel.`,
          artifact,
        };
      } catch (error) {
        return { text: error instanceof Error ? error.message : String(error) };
      }
    }
    let sourceFile: string | null = null;
    if (hasPath) {
      sourceFile = this.#artifactSource(record, String(input.path).trim());
      if (!sourceFile) {
        return { text: `There is no file at ${String(input.path)} in the working folder${record.copilotSessionId ? ' or this session\'s files folder' : ''}.` };
      }
    }
    try {
      const { artifact, created } = this.#artifacts.publish(
        record.scopeId,
        { id: input.id, title: input.title, summary: input.summary, filename: input.filename, etag: input.etag, open: input.open, ...(hasPath ? { sourceFile } : { content: input.content }) },
        { by: 'ai', sessionId: record.id, sessionTitle: sessionLabel(record) },
      );
      const total = this.#artifacts.list(record.scopeId).artifacts.length;
      if (!record.hookRun) {
        const body = typeof input.content === 'string' ? input.content : '';
        this.#fireHooksLater(record, { trigger: 'artifact-published', artifact: { title: artifact.title, text: body }, text: `${artifact.title}\n${body}` });
      }
      return {
        text: `${created ? 'Published' : 'Updated'} artifact "${artifact.title}" (id ${artifact.id}, ${artifact.kind}, ${artifact.filename}, etag ${artifact.etag}). `
          + `The user sees it in the Workspace artifacts tab of this repo; link it in your reply as [${artifact.title}](howlness:artifact/${artifact.id}). `
          + `${total} artifact${total === 1 ? '' : 's'} in this repo. To change it later, publish again with this id.`,
        artifact,
      };
    } catch (error) {
      return { text: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * A relative link a session wrote that is not in its folder (`files/mockup.png` of a Copilot session lives in the
   * CLI's own state folder): copied into the repo collection once, so the user can open it. Null when not found.
   */
  recoverArtifact(sessionId: string, wanted: string): RepoArtifact | null {
    const record = this.#records.get(sessionId);
    if (!record?.copilotSessionId) return null;
    const relative = String(wanted ?? '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
    if (!relative) return null;
    const root = path.join(copilotHome(), 'session-state', record.copilotSessionId);
    let file: string;
    try {
      file = safeJoin(root, relative);
      if (!fs.statSync(file).isFile()) return null;
    } catch {
      return null;
    }
    this.migrateArtifacts(record.scopeId);
    const filename = path.basename(file);
    const existing = this.#artifacts.list(record.scopeId).artifacts
      .find((item) => item.sessionId === record.id && item.filename === storedFilename(filename, filename));
    if (existing) return existing;
    const title = filename.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() || filename;
    return this.#artifacts.publish(
      record.scopeId,
      { title, summary: `Linked by the session as ${relative}`, sourceFile: file, filename },
      { by: 'ai', sessionId: record.id, sessionTitle: sessionLabel(record) },
    ).artifact;
  }

  #publishPlan(record: SessionRecord, plan: SessionPlan): void {
    this.#publishSummary(record);
    this.#hub.publish({ type: 'plan', sessionId: record.id, plan });
    this.#fireHooksLater(record, { trigger: 'plan-changed', plan: describePlan(plan), text: describePlan(plan) });
  }

  /** Re-send the last prompt after a failure or an interruption, keeping the same thread. */
  async retry(sessionId: string, by?: SessionRecord): Promise<void> {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    if (this.#live.get(sessionId)?.running) throw fail('the session is still working', 409);
    const newestFirst = [...this.#timeline.list(sessionId)].reverse();
    const lastTurn = newestFirst.find((item) => item.kind === 'user');
    const lastUser = newestFirst.find((item) => item.kind === 'user' && (item.text !== '' || !!item.quotes?.length));
    const text = lastUser && lastUser.kind === 'user' ? lastUser.text : this.#live.get(sessionId)?.lastPrompt;
    if (!text && !(lastUser?.kind === 'user' && lastUser.quotes?.length)) throw fail('there is nothing to retry yet', 409);
    // The same message again, with what was attached and quoted to it.
    await this.message(sessionId, text ?? '', lastUser?.kind === 'user' ? lastUser.attachments ?? [] : [], {
      quotes: lastUser?.kind === 'user' ? lastUser.quotes : undefined,
      // A lead's recovery is not the user writing again: it keeps the user's recovery allowance and says who did it.
      from: by ? 'app' : lastUser?.kind === 'user' ? lastUser.from : undefined,
      sender: by ? this.#senderOf(by) : lastUser?.kind === 'user' ? lastUser.sender : undefined,
      note: 'The previous attempt failed or was interrupted. Continue the same task from where it stopped, check what is already done, and do not repeat completed steps.',
      // A reminder boundary closed the old visible turn, so a retry after it needs another visible prompt.
      retry: lastTurn === lastUser,
    });
  }

  /**
   * retry_session / resume_session of a lead: the Retry button's continue-where-it-stopped, for a session the lead
   * launched or watches, at most `leadRecoveries` times before the user has to decide. The result is the tool's text.
   */
  async #recover(by: SessionRecord, sessionId: string, action: 'retry' | 'resume'): Promise<string> {
    const target = this.#records.get(sessionId) ?? null;
    const cap = this.#resilience().leadRecoveries;
    const refused = recoveryRefusal(
      { id: by.id, lead: !!leadRole(by) },
      target && { ...target, running: this.#live.get(target.id)?.running === true },
      action,
      cap,
    );
    if (refused) throw new Error(`not recovered: ${refused}`.replace(/\.$/, ''));
    const record = target!;
    record.recoveries = (record.recoveries ?? 0) + 1;
    this.#recovering.set(record.id, by.id);
    this.#save();
    this.#refreshContacts();
    this.#publishSummary(record);
    try {
      await this.retry(record.id, by);
    } catch (error) {
      record.recoveries = Math.max(0, (record.recoveries ?? 1) - 1);
      this.#recovering.delete(record.id);
      this.#save();
      this.#publishSummary(record);
      throw error;
    }
    return `Recovering "${sessionLabel(record)}" (${record.id}): it continues from where it stopped (recovery ${record.recoveries} of ${cap}). `
      + 'Its result arrives as your next message; if it fails again you hear that too. Do not retry again before then.';
  }

  /**
   * `lead` hears every failure of `targetId`, whatever turn it is, until it unwatches. `asked` is a watch the lead
   * asked for (watch_session, notify_me): it counts in any scope. The implicit one of a plain message_session is
   * only kept for a session of the lead's own workspace.
   */
  #watchFailures(lead: SessionRecord, targetId: string, asked: boolean): void {
    if (!leadRole(lead)) return;
    const target = this.#records.get(targetId);
    if (!target || target.id === lead.id) return;
    if (!failureWatchCounts(this.#homeOf(lead), this.#homeOf(target), asked)) return;
    let changed = false;
    if (!(target.watchedBy ?? []).includes(lead.id)) {
      target.watchedBy = [...(target.watchedBy ?? []), lead.id];
      changed = true;
    }
    if (asked && !(target.watchedAsked ?? []).includes(lead.id)) {
      target.watchedAsked = [...(target.watchedAsked ?? []), lead.id];
      changed = true;
    }
    if (changed) this.#save();
  }

  /** The repo, folder or multi-repo workspace a session belongs to, for the scope rules of coordination.ts. */
  #homeOf(record: SessionRecord): { scopeId: string; workspace: string | null } {
    return { scopeId: record.scopeId, workspace: workspaceOf(this.#scopes, record.scopeId)?.id ?? null };
  }

  removeTimelineItem(sessionId: string, itemId: string): boolean {
    if (!this.#records.has(sessionId)) throw fail('session not found', 404);
    return this.#timeline.removeItem(sessionId, itemId);
  }

  /** A text file of the session's working folder, for the `howl-code` widget. */
  /** The session's working folder, or null when there is no such session. */
  cwdOf(sessionId: string): string | null {
    return this.#records.get(sessionId)?.cwd ?? null;
  }

  readSessionFile(sessionId: string, relative: string): { content: string; truncated: boolean; binary: boolean } {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    const file = safeJoin(record.cwd, relative);
    const stat = fs.statSync(file);
    const buffer = fs.readFileSync(file);
    const binary = buffer.subarray(0, 4000).includes(0);
    if (binary) return { content: '', truncated: false, binary: true };
    const truncated = buffer.length > 400_000;
    void stat;
    return { content: buffer.subarray(0, 400_000).toString('utf8'), truncated, binary: false };
  }

  /**
   * A relative link that points into a Copilot session's own state folder (`files/summary.md`), read without
   * publishing it: the hover card shows it as the artifact it becomes when opened. Null when it is not there.
   */
  readLinkedFile(sessionId: string, wanted: string): { content: string; truncated: boolean; binary: boolean; title: string; artifact: RepoArtifact | null } | null {
    const record = this.#records.get(sessionId);
    if (!record?.copilotSessionId) return null;
    const relative = String(wanted ?? '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
    if (!relative) return null;
    let file: string;
    try {
      file = safeJoin(path.join(copilotHome(), 'session-state', record.copilotSessionId), relative);
      if (!fs.statSync(file).isFile()) return null;
    } catch {
      return null;
    }
    const filename = path.basename(file);
    const artifact = this.#artifacts.list(record.scopeId).artifacts
      .find((item) => item.sessionId === record.id && item.filename === storedFilename(filename, filename)) ?? null;
    const title = artifact?.title ?? (filename.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim() || filename);
    const buffer = fs.readFileSync(file);
    if (buffer.subarray(0, 4000).includes(0)) return { content: '', truncated: false, binary: true, title, artifact };
    return { content: buffer.subarray(0, 400_000).toString('utf8'), truncated: buffer.length > 400_000, binary: false, title, artifact };
  }

  /** Whether `wanted` is a file in a Copilot session's own state folder, without reading a byte of it. */
  hasLinkedFile(sessionId: string, wanted: string): boolean {
    const record = this.#records.get(sessionId);
    if (!record?.copilotSessionId) return false;
    const relative = String(wanted ?? '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
    if (!relative) return false;
    try {
      return fs.statSync(safeJoin(path.join(copilotHome(), 'session-state', record.copilotSessionId), relative)).isFile();
    } catch {
      return false;
    }
  }

  /** Claims the session synchronously, so a message arriving while this run is prepared queues instead of racing it. */
  async #startRun(
    live: LiveSession,
    text: string,
    attachments: AttachmentRef[],
    from?: MessageOrigin,
    quotes?: SentQuote[],
    note?: string,
    sender?: MessageSender,
    retry = false,
    clientId?: string,
    silentPlanTurn = false,
    inbox?: InboxMessage,
  ): Promise<{ settled: Promise<void> }> {
    live.starting = true;
    live.cancelStart = false;
    live.silentPlanTurn = silentPlanTurn;
    try {
      return await this.#prepareAndPrompt(live, text, attachments, from, quotes, note, sender, retry, clientId, inbox);
    } finally {
      live.starting = false;
      live.cancelStart = false;
    }
  }

  async #prepareAndPrompt(
    live: LiveSession,
    text: string,
    attachments: AttachmentRef[],
    from?: MessageOrigin,
    quotes?: SentQuote[],
    note?: string,
    sender?: MessageSender,
    retry = false,
    clientId?: string,
    inbox?: InboxMessage,
  ): Promise<{ settled: Promise<void> }> {
    const record = live.record;
    live.turnStart = { at: Date.now(), from, queuedMs: live.queuedMs };
    // A host the user names in their own message is one they mean the session to reach.
    if (!from || from === 'resend') for (const host of hostsIn(text)) live.taint.hosts.add(host);
    live.queuedMs = undefined;
    // Whatever became of the compaction, the prompt goes after it.
    await this.#compacting.get(record.id)?.catch(() => undefined);
    // PI can still be finishing the last turn (its settle hooks, an automatic compaction) when the engine
    // already counts it as over: prompting then fails with "Agent is already processing". Wait for it.
    if (live.session) await live.session.waitForIdle().catch(() => undefined);
    // A model deferred from a previous turn takes effect now, before the prompt composes,
    // so the turn it was picked during finished on its own model.
    await this.#applyPendingModel(live);
    await this.#applyFusionTier(live);
    // A pick recorded during an earlier turn (or one Apply now stopped) takes effect with this prompt.
    await this.#applyPendingConfig(live);
    await this.#applyMode(live);
    await this.#applyPersona(live);
    // Smart compact: a large, idle conversation starts this prompt on a fresh model context (ADR-0096).
    // A question from a sub-agent stays on the context that gave it the task.
    if (!inbox?.parentQuestion) await this.#rolloverIfDue(live, from, retry);
    // What composing marks as told to the model, to take back when the prompt never reaches it.
    const untold = {
      copilotGreeted: record.copilotGreeted, copilotRecap: record.copilotRecap, copilotRecapReason: record.copilotRecapReason,
      copilotRewound: record.copilotRewound, copilotPersona: record.copilotPersona, piRecap: record.piRecap, piRecapReason: record.piRecapReason,
      skillsReinject: record.skillsReinject, skillsSent: record.skillsSent, modeAnnounced: record.modeAnnounced,
    };
    // The user's own message is in the thread before the hooks judge it, so their row lands under it.
    if (!retry && !live.silentPlanTurn && !inbox) this.#appendUser(live, text, attachments, from, quotes, sender, clientId);
    let sentText = live.silentPlanTurn
      ? `<internal_plan_reminder>${text}\nUpdate the plan if needed. Do not acknowledge this reminder; reply exactly ${QUIET_REPLY} when done.</internal_plan_reminder>`
      : text;
    const hookNotes: string[] = [];
    if (this.#hooks && !record.hookRun) {
      const byUser = (!from || from === 'resend') && !retry;
      if (byUser) this.#hooks.resetTurn(record.id);
      this.#hooks.beginTurn(record.id);
      this.#hooks.idleStop(record.id);
      if (!retry && live.meta.turns.length === 0) {
        hookNotes.push(...(await this.#fireHooks(record, { trigger: 'session-start', prompt: text, text })).context);
      }
      if (byUser) {
        const hooked = await this.#fireHooks(record, { trigger: 'user-prompt', prompt: text, text });
        hookNotes.push(...hooked.context);
        if (hooked.deny) {
          const item: TimelineItem = { kind: 'error', id: timelineItemId('err'), at: nowIso(), text: `Not sent to the agent: ${hooked.deny.reason}` };
          this.#timeline.append(record.id, item);
          this.#hub.publish({ type: 'timeline.item', sessionId: record.id, item });
          this.#publishSummary(record);
          return { settled: Promise.resolve() };
        }
        if (hooked.prompt) sentText = hooked.prompt;
      }
    }
    let prompt = await this.#composePrompt(live, sentText, attachments, quotes, note);
    const pendingNotes = [...hookNotes, ...(live.hookNotes ?? [])];
    live.hookNotes = [];
    if (pendingNotes.length) prompt = `${hookNoteText(pendingNotes, 'Notes from the user\'s agentic hooks:')}\n\n${prompt}`;
    const notification = from === 'app' && !!sender && isAppNotification(text);
    live.notificationReply = notification && !inbox?.parentQuestion;
    if (inbox) prompt = this.#inboxPrompt(record, inbox, prompt);
    else {
      if (sender && from !== 'app') prompt = `${senderNote(sender)}\n\n${prompt}`;
      if (notification) prompt = `${prompt}\n\n${this.#toolNames(record, notificationRule(leadRole(record)))}`;
    }
    const context = contextHeader(await this.#repoContext(record));
    if (context && context !== live.lastContext) {
      prompt = `${context}\n\n${prompt}`;
      live.lastContext = context;
    }
    const workspace = this.#workspaceBlock(record);
    if (workspace && workspace !== live.lastWorkspace) {
      prompt = `${workspace}\n\n${prompt}`;
      live.lastWorkspace = workspace;
    }
    // Hidden runs have nobody to ask and their own short prompts.
    if (!record.hookRun) {
      const context = this.#taintContext(record);
      const approvals = approvalGuidance(this.#policyFor(record), [...new Set([context.cwd, ...context.writableDirs])]);
      if (approvals !== live.lastApprovals) {
        prompt = `<approvals>\n${approvals}\n</approvals>\n\n${prompt}`;
        live.lastApprovals = approvals;
      }
    }
    if (record.backend === 'copilot' && !record.copilotGreeted) {
      // The CLI takes no system prompt from us: the instructions travel with the first prompt, and again after a compaction.
      // The engine's MCP endpoint serves howlness's own tools (see copilotMcpTools); without it the CLI has none of them.
      const mcp = this.#engineUrl() !== null;
      const parts = harnessParts({
        backend: 'copilot',
        presetPrompt: this.#presetFor(record).systemPromptAppend,
        artifacts: mcp,
        rename: mcp && !leadRole(record),
        emoji: mcp && !leadRole(record),
        notes: mcp,
        plan: mcp,
        nextSteps: live.canSuggest,
        ui: mcp && this.#copilotUiTools(record).length > 0,
        lead: !!leadRole(record),
        solo: !leadRole(record),
        untrusted: true,
        capabilities: mcp ? capabilitySummary(await this.#capabilitySnapshot(record), askCardsAllowed(record.mode)) : undefined,
        contributed: this.#contributedPrompt(record),
      });
      const sections = parts.map((part) => part.text);
      this.#costs.copilotStart(record.id, {
        instructions: instructionSizes(parts),
        ownTools: mcp ? tokensOfText(JSON.stringify(this.copilotMcpTools(record.id).tools())) : 0,
        repo: repoInstructionTokens(record.cwd),
      });
      if (mcp && this.copilotMcpTools(record.id).tools().some((tool) => tool.name === 'start_command')) {
        sections.push('Commands that keep running (a dev server, a watcher) or take more than about a minute: use howlness\'s start_command, '
          + 'not your own shell\'s background or async mode, & or nohup. The user sees and can stop only the ones started with it, and you get a message when one ends. '
          + 'Stop a server with stop_command when the work that needed it is done, unless the user wants to keep it.');
      }
      if (mcp && this.copilotMcpTools(record.id).tools().some((tool) => tool.name === 'task')) {
        sections.push('To hand work to a sub-agent, use howlness\'s task tool (howlness-task), never a built-in sub-agent, agent or fleet tool. '
          + 'The user sees each one in the Sub-agents tab, can stop it or write to it there, and its result comes back to you. '
          + 'A long job goes out with background: true and its result arrives as your next message.');
      }
      const offSkills = scopeCopilotOff('skill', record.scopeId);
      const offMcp = scopeCopilotOff('mcp', record.scopeId);
      if (offSkills.length || offMcp.length) {
        // The CLI's switches are app-wide: what this workspace turned off is named here (skills) and refused (MCP tools).
        sections.push(['The user switched these off in this workspace (Workspace settings):',
          offSkills.length ? `- Skills: ${offSkills.join(', ')}. Do not load or follow them here, even if they are listed.` : '',
          offMcp.length ? `- MCP servers: ${offMcp.join(', ')}. Their tools are refused here; do not call them.` : '',
        ].filter(Boolean).join('\n'));
      }
      const persona = this.#presetFor(record);
      // A CLI conversation started over (a recap) never heard the earlier persona: nothing to replace.
      if (!record.copilotRecap && record.copilotPersona && record.copilotPersona !== persona.id) sections.unshift(personaChangeNote(persona.name));
      record.copilotPersona = persona.id;
      if (record.copilotRecap) {
        const reason = record.copilotRecapReason ?? (record.copilotRewound ? 'rewound' : 'lost');
        prompt = previousConversation({ id: record.id, items: this.#recapItems(record.id, reason), reason, readsTranscript: mcp, of: record.sideOf, plan: live.meta.plan, ...this.#recapSkills(record) }) + prompt;
        record.copilotRecap = false;
        record.copilotRecapReason = null;
        record.copilotRewound = false;
      }
      prompt = `${harnessBlock(sections)}\n\n${prompt}`;
      if (process.env.HOWLNESS_DEBUG) console.error(`[session] harness instructions (copilot)\n${sections.join('\n\n')}`);
      record.copilotGreeted = true;
      live.promptsSinceGuidance = 0;
      this.#save();
    } else if (record.backend !== 'copilot' && record.piRecap) {
      // PI is told who it is by the system prompt of the session it opens (see #open), which a switch builds afresh: only
      // the chat it never saw travels with the first prompt, as the same recap a Copilot resume gets.
      const reason = record.piRecapReason ?? 'switch';
      prompt = previousConversation({ id: record.id, items: this.#recapItems(record.id, reason), reason, readsTranscript: true, of: record.sideOf, plan: live.meta.plan, ...this.#recapSkills(record) }) + prompt;
      record.piRecap = false;
      record.piRecapReason = null;
      this.#save();
    } else if (!notification && record.backend === 'copilot' && live.canSuggest) {
      live.promptsSinceGuidance = (live.promptsSinceGuidance ?? 0) + 1;
      if (live.promptsSinceGuidance >= NEXT_STEPS_REMINDER_EVERY) {
        prompt = `<reminder>${nextStepsGuidance('copilot')}</reminder>\n\n${prompt}`;
        live.promptsSinceGuidance = 0;
      }
    }
    const images = await this.#imagesOf(attachments);
    live.lastPrompt = text;
    live.lastAttachments = attachments;
    live.lastQuotes = quotes ?? [];
    const byUser = !inbox && (!from || from === 'resend');
    this.#limits.begin(record.id);
    // A request from the user while the header still draws the previous request's finished plan: the mark is set now, and
    // the agent hears it before its first tool call (the end-of-turn nudge is too late, and skipped once the turn wrote any plan).
    const planNote = byUser && !retry && !live.silentPlanTurn && live.canPlan !== false ? planBeforeRequestNote(live.meta.plan) : null;
    if (planNote) prompt = `<internal_plan_note>${planNote}\nDo not acknowledge this note.</internal_plan_note>\n\n${prompt}`;
    if (byUser && record.kind === 'workspace-master') record.requestAt = nowIso();
    if (record.kind === 'workspace-master') {
      const digest = await this.#digest(record);
      if (digest) prompt = `<session_state>\n${digest}\n</session_state>\n\n${prompt}`;
    }
    if (live.cancelStart) {
      Object.assign(record, untold);
      live.lastContext = undefined;
      live.lastWorkspace = undefined;
      live.lastApprovals = undefined;
      this.#save();
      if (inbox) record.stoppedBy ??= live.stopBy ?? 'user';
      if (live.silentPlanTurn) return { settled: Promise.resolve() };
      if (inbox) {
        this.#save();
        return { settled: Promise.resolve() };
      }
      // Stop was pressed while this turn was still being prepared: it never reaches the model.
      this.#timeline.append(record.id, {
        kind: 'cancelled',
        id: timelineItemId('cx'),
        at: nowIso(),
        text,
        runId: '',
        attachments: attachments.length ? attachments : undefined,
        quotes: quotes?.length ? quotes : undefined,
      });
      this.#hub.publish({ type: 'message.cancelled', sessionId: record.id, runId: '', text });
      this.#publishSummary(record);
      return { settled: Promise.resolve() };
    }
    const settled = new Promise<void>((resolve, reject) => {
      live.settleResolve = resolve;
      live.settleReject = reject;
    });
    // The settings this turn's requests run with, as they are in force now (pending picks were applied above): the
    // thread records them on each reply, so a reader can see what a message was actually produced with.
    live.settings = this.#requestSettings(record);
    this.#watchDailyCredits(record);
    live.creditsSeen = record.credits ?? 0;
    live.callsSeen = readSessionCalls(record.copilotSessionId)?.length;
    record.stoppedBy = null;
    if (inbox) this.#acceptInbox(live, inbox);
    // Mark where the reminder's work starts without showing its prompt.
    if (live.silentPlanTurn) this.#appendUser(live, '', [], 'internal');
    await this.#promptNow(live, prompt, images);
    return { settled };
  }

  async #promptNow(live: LiveSession, prompt: string, images: Array<{ data: string; mimeType: string }>): Promise<void> {
    const record = live.record;
    live.running = true;
    live.runId = shortId('run');
    live.costRun = live.runId;
    // A hint is about the turn before: writing on is an answer to it too.
    if (record.costHint) record.costHint = { ...record.costHint, done: true };
    this.#costs.runStarted(record.id, live.runId);
    live.lastText = '';
    live.carriedReply = undefined;
    live.thinkingText = '';
    live.pendingReply = undefined;
    live.lastReply = undefined;
    live.standingReplyId = undefined;
    live.finalReplyId = undefined;
    live.hookSettling = false;
    live.nextStepsChecked = false;
    live.nextStepsRetried = false;
    live.statusReports = undefined;
    live.answerPublished = false;
    live.answerRetried = false;
    live.quietFinal = false;
    live.providerError = null;
    live.transientAttempts = 0;
    this.#beginTurn(live);
    this.#turnStartedAt.set(record.id, Date.now());
    this.#hooks?.idleStop(record.id);
    record.state = 'running';
    record.updatedAt = nowIso();
    this.#save();
    this.#hub.publish({
      type: 'run.start',
      sessionId: record.id,
      runId: live.runId,
      model: record.model ?? null,
      thinking: record.thinking,
    });
    this.#publishSummary(record);
    if (record.backend === 'copilot') {
      void this.#copilotPrompt(live, prompt, images);
      return;
    }
    void live.session!.prompt(prompt, {
      images: images.length ? (images as never) : undefined,
      expandPromptTemplates: true,
      source: 'interactive',
    }).catch((error) => {
      this.#failRun(live, error);
    });
  }

  /** One Copilot turn: stream events arrive through `#onCopilotEvent`. */
  async #copilotPrompt(
    live: LiveSession,
    prompt: string,
    images: Array<{ data: string; mimeType: string }>,
  ): Promise<void> {
    const session = live.copilot;
    if (!session) {
      this.#failRun(live, new Error('the Copilot session is not open'));
      return;
    }
    try {
      const result = await session.prompt(prompt, images);
      if (live.interrupting) {
        live.interrupting.cancelled = result.stopReason === 'cancelled';
        // abort owns settlement, including the cancelled row. Do not drain queued work.
        return;
      }
      if (!live.running) return;
      const blocked = this.#blockedTurn(live, result.stopReason === 'cancelled');
      if (blocked) {
        this.#failRun(live, new Error(blocked));
        this.#followUpAfterRefusal(live);
        return;
      }
      this.#settle(live, result.stopReason === 'cancelled');
    } catch (error) {
      if (!live.running) return;
      this.#failRun(live, error);
    }
  }

  /**
   * The CLI ended this turn because howlness refused a tool call: the turn failed, with the refusals as its reason,
   * so the thread and the lead that launched the session hear why instead of "Operation cancelled by user".
   * A Stop the user pressed is theirs, not a refusal.
   */
  #blockedTurn(live: LiveSession, cancelled: boolean): string | null {
    if (live.stopBy) return null;
    return refusedTurnMessage(live.turnDenials ?? [], live.lastText, cancelled);
  }

  /**
   * A refused turn goes through `#failRun`, which skips `#afterTurnHooks`, so the note a refusal queued ("take another
   * way") would wait for a later turn that settles. It is sent now instead, as the next turn, and the agent can try again
   * with a safer call. The refusal itself stands: nothing here lets the refused call run. At most `MAX_REFUSAL_FOLLOW_UPS`
   * in a row, until the user writes or a turn settles. A hidden hook run has no one to retry for: its refusal is "no decision".
   */
  #followUpAfterRefusal(live: LiveSession): void {
    const followUp = live.hookFollowUp ?? [];
    live.hookFollowUp = [];
    if (!followUp.length || live.record.hookRun) return;
    const sent = live.refusalFollowUps ?? 0;
    if (sent >= MAX_REFUSAL_FOLLOW_UPS) return;
    live.refusalFollowUps = sent + 1;
    this.#sendFollowUp(live.record.id, followUp, true);
  }

  /**
   * The log says who wrote a follow-up: "agentic hook" only when every note is a hook's. A refusal by howlness itself is
   * from the app — not `internal`, which would hide the turn the agent answers it in.
   */
  #sendFollowUp(sessionId: string, followUp: Array<{ text: string; hook: boolean }>, afterRefusal: boolean): void {
    const text = followUp.map((note) => note.text).join('\n');
    const options = followUp.every((note) => note.hook) ? { from: 'hook' as const, afterRefusal } : { from: 'app' as const, afterRefusal };
    setTimeout(() => {
      this.message(sessionId, text, [], options).catch(() => undefined);
    }, 0).unref?.();
  }

  /** Starts the clock of a turn: its queue wait and start-up are known by now, the rest accrues from events. */
  #beginTurn(live: LiveSession): void {
    const start = live.turnStart;
    live.turnStart = null;
    live.turnLagOff?.();
    const previous = live.meta.turns[live.meta.turns.length - 1];
    const now = Date.now();
    const clock = new TurnClock({
      n: (previous?.n ?? 0) + 1,
      from: start?.from,
      queuedMs: start?.queuedMs,
      prepMs: start ? now - start.at : 0,
    });
    live.turn = clock;
    live.turnFrom = start?.from;
    live.turnWork = { started: 0, messaged: 0, sincePlan: 0, wrotePlan: false, internal: start?.from === 'internal' };
    live.turnDenials = [];
    live.refusalNotices = [];
    live.approvedStarts = [];
    // One nudge per prompt: an app message is not a prompt, so the turn it starts cannot nudge again.
    if (start?.from !== 'app' && start?.from !== 'internal') {
      live.planNudged = false;
      live.leakNudged = false;
    }
    live.turnLagOff = loopLag.watch((lag) => clock.lag(lag));
  }

  #endTurn(live: LiveSession, end: TurnRecord['end'], error?: string): TurnRecord | null {
    const clock = live.turn;
    live.turnLagOff?.();
    live.turnLagOff = null;
    live.turn = null;
    if (!clock) return null;
    const turn = clock.end(end, error);
    if (live.costRun) this.#costs.runEnded(live.record, live.costRun, end, turn.durationMs, live.finalReplyId);
    live.costRun = null;
    live.meta.turns = pushTurn(live.meta.turns, turn);
    this.#saveMeta(live.record, live.meta);
    return turn;
  }

  #settle(live: LiveSession, aborted: boolean): void {
    if (!live.running) return;
    if (!aborted && live.hookSettling) return;
    if (!aborted && this.#requiresNextSteps(live) && !live.nextStepsChecked) {
      if (live.nextStepsRetried) {
        // Preserve a useful draft, but don't bypass the user's before-output hooks or report a completed turn.
        if (live.pendingReply && !this.#hasOutputHooks(live)) this.#publishReply(live, live.pendingReply);
        this.#failRun(live, new Error('The agent did not complete the required next-step check (suggest_next_steps). The turn did not finish; work may already have run.'));
        return;
      }
      live.nextStepsRetried = true;
      this.#continueFinalization(live, nextStepsRetry(live.record.backend === 'copilot' ? 'copilot' : 'pi'));
      return;
    }
    // A quiet final (NO_REPLY) cannot complete a real request that has had no answer: the model read a reminder as
    // the end of the turn and the user was left with an empty thread. Ask once for the answer, then fail.
    if (!aborted && live.quietFinal && this.#mustAnswer(live) && !this.#hasVisibleAnswer(live)) {
      this.#askForMissingAnswer(live);
      return;
    }
    // The agent says it is done: the before-agent-output hooks decide whether that answer is final.
    if (!aborted && this.#hasOutputHooks(live)) {
      live.hookSettling = true;
      const runId = live.runId;
      void this.#hooksBeforeOutput(live).catch((error: unknown) => {
        if (live.running && live.runId === runId) this.#failRun(live, error);
      });
      return;
    }
    this.#settleNow(live, aborted);
  }

  /** Engine-written prompt text, with the howlness tools named as this session's backend shows them. */
  #toolNames(record: SessionRecord, text: string): string {
    return record.backend === 'copilot' ? copilotToolNames(text) : text;
  }

  #requiresNextSteps(live: LiveSession): boolean {
    return live.canSuggest && !live.silentPlanTurn && !live.record.hookRun && !live.stopBy;
  }

  /**
   * Whether the running turn owes the user a visible answer. A prompt from a person (or another session's message)
   * does; internal turns, notification replies, hook runs and silent plan turns may end quietly with NO_REPLY.
   */
  #mustAnswer(live: LiveSession): boolean {
    if (live.silentPlanTurn || live.notificationReply || live.record.hookRun) return false;
    const from = live.turnFrom;
    return from === undefined || from === 'resend' || from === 'workspace-master' || from === 'session' || from === 'review';
  }

  /** Whether this turn already put an answer in front of the user: published, or held for settlement. */
  #hasVisibleAnswer(live: LiveSession): boolean {
    if (live.answerPublished) return true;
    const pending = live.pendingReply?.text.trim() ?? '';
    if (pending && !isQuietReply(pending)) return true;
    const last = live.lastText.trim();
    return !!last && !isQuietReply(last);
  }

  /**
   * A real turn ended with no answer: ask once for the real reply instead of settling an empty turn. A second quiet
   * final fails the turn, so a model that keeps answering NO_REPLY never leaves the user with nothing.
   */
  #askForMissingAnswer(live: LiveSession): void {
    live.lastText = '';
    if (live.pendingReply && isQuietReply(live.pendingReply.text)) {
      live.pendingReply = undefined;
      live.finalReplyId = undefined;
    }
    if (live.answerRetried) {
      this.#failRun(live, new Error('The agent ended the turn without answering (NO_REPLY), so there is no reply to show.'));
      return;
    }
    live.answerRetried = true;
    // The next-step check, if any, has already passed or is not required for this turn: the model is asked for the
    // answer itself now, and what it writes is published like any other reply.
    if (live.nextStepsChecked) live.nextStepsRetried = false;
    this.#continueFinalization(live, ANSWER_RETRY);
  }

  #hasOutputHooks(live: LiveSession): boolean {
    return !live.silentPlanTurn && !live.record.hookRun && !live.stopBy
      && this.#hooks?.any('before-agent-output', live.record.scopeId) === true;
  }

  /** Continue the original turn, not the editable queue or a new user prompt. */
  #continueFinalization(live: LiveSession, feedback: string): void {
    const runId = live.runId;
    live.hookSettling = true;
    const resume = async () => {
      if (live.session) await live.session.waitForIdle();
      if (!live.running || live.runId !== runId || live.stopBy) return;
      live.hookSettling = false;
      if (live.session) await live.session.prompt(feedback, { expandPromptTemplates: false, source: 'interactive' });
      else await this.#copilotPrompt(live, feedback, []);
    };
    void resume().catch((error: unknown) => {
      if (live.running && live.runId === runId) this.#failRun(live, error);
    });
  }

  async #hooksBeforeOutput(live: LiveSession): Promise<void> {
    const record = live.record;
    const runId = live.runId;
    const reply = live.lastText;
    const result = await this.#fireHooks(record, { trigger: 'before-agent-output', prompt: live.lastPrompt, reply, text: reply });
    // Stopped while the hooks ran: the stop settles the turn.
    if (!live.running || live.runId !== runId) return;
    if (result.reply && result.reply !== reply) this.#rewriteLastReply(live, reply, result.reply, result.rewrittenBy);
    if (result.redo) {
      const feedback = `${result.redo}\n\nContinue the task with this feedback, then give your final answer again.`;
      const item: TimelineItem = { kind: 'user', id: timelineItemId('u'), at: nowIso(), text: feedback, from: 'hook' };
      this.#timeline.append(record.id, item);
      this.#hub.publish({ type: 'timeline.item', sessionId: record.id, item });
      live.lastText = '';
      live.pendingReply = undefined;
      live.finalReplyId = undefined;
      live.nextStepsChecked = false;
      live.nextStepsRetried = false;
      this.#continueFinalization(live, feedback);
      return;
    }
    live.hookSettling = false;
    this.#settleNow(live, false);
  }

  /** Puts a hook's rewrite in place of the turn's last answer, keeping what the agent wrote one click away. */
  #rewriteLastReply(live: LiveSession, original: string, text: string, by: string[]): void {
    if (live.pendingReply) {
      const last = live.pendingReply;
      live.pendingReply = { ...last, text, original: last.original ?? original, rewrittenBy: [...new Set([...(last.rewrittenBy ?? []), ...by])] };
      live.lastText = text;
      return;
    }
    const items = this.#timeline.list(live.record.id);
    const last = [...items].reverse().find((item) => item.kind === 'assistant');
    if (!last || last.kind !== 'assistant') return;
    const item: TimelineItem = { ...last, text, original: last.original ?? original, rewrittenBy: [...new Set([...(last.rewrittenBy ?? []), ...by])] };
    this.#timeline.replace(live.record.id, item);
    this.#hub.publish({ type: 'timeline.item', sessionId: live.record.id, item });
    if (live.lastReply?.id === item.id) live.lastReply = { id: item.id, text };
    live.lastText = text;
  }

  #attachTurnTime(live: LiveSession, turn: TurnRecord): void {
    const id = live.finalReplyId;
    if (!id) return;
    const item = this.#timeline.list(live.record.id).find((entry) => entry.id === id);
    if (!item || item.kind !== 'assistant') return;
    const updated: TimelineItem = { ...item, turnMs: Math.max(0, Math.round(turn.prepMs + turn.durationMs)) };
    this.#timeline.replace(live.record.id, updated);
    this.#hub.publish({ type: 'timeline.item', sessionId: live.record.id, item: updated });
  }

  #settleNow(live: LiveSession, aborted: boolean): void {
    if (!live.running) return;
    this.#withdrawInbox(live);
    this.#withdrawSteers(live, false);
    if (!aborted && live.pendingReply) this.#publishReply(live, live.pendingReply, true);
    live.pendingReply = undefined;
    live.lastReply = undefined;
    live.hookSettling = false;
    this.#clearTransient(live);
    live.running = false;
    const runId = live.runId ?? '';
    live.runId = null;
    const turn = this.#endTurn(live, aborted ? 'aborted' : 'done');
    // The whole turn's time (prep + run to settle) goes on the turn's final assistant item; never on an aborted or
    // failed turn, nor on intermediate messages.
    if (!aborted && turn?.end === 'done') this.#attachTurnTime(live, turn);
    live.finalReplyId = undefined;
    const quiet = live.silentPlanTurn || !!live.record.hookRun || (!aborted && (live.notificationReply || turn?.from === 'internal')
      && (!live.lastText.trim() || isQuietReply(live.lastText))
      && !live.questions.size && !live.secrets.size && !live.approvals.size && !live.turnWork?.offeredNextSteps);
    // A turn that is over cannot receive an answer: never leave its cards (and the locked composer) open.
    if (live.questions.size || live.secrets.size || live.approvals.size) {
      live.questions.clear();
      live.secrets.clear();
      live.approvals.clear();
    }
    this.#settleWaiting(live.record, live.meta, nowIso());
    live.record.state = aborted ? 'interrupted' : 'idle';
    // Who stopped it, so the thread can tell a deliberate interruption (a Stop, Apply now's stop-and-continue) from a
    // turn the engine itself lost. Cleared whenever a turn ends on its own or a new one starts.
    live.record.stoppedBy = aborted ? (live.stopBy ?? 'user') : null;
    live.stopBy = undefined;
    live.record.updatedAt = nowIso();
    live.record.lastTurnEndedAt = live.record.updatedAt;
    // The session card keeps the last result, not an acknowledgement of a reminder or report.
    if (!aborted && !quiet && turn?.from !== 'internal') live.record.lastResult = oneLine(live.lastText, 240) || null;
    this.#save();
    this.#hub.publish({
      type: 'run.end',
      sessionId: live.record.id,
      runId,
      reason: aborted ? 'aborted' : 'done',
      ...(quiet ? { quiet: true } : {}),
    });
    this.#flushRefusalNotices(live, true);
    this.#publishSummary(live.record);
    live.settleResolve?.();
    live.settleResolve = null;
    live.settleReject = null;
    // A turn that ended on its own releases the next queued message; a stopped
    // turn leaves the queue for the user to decide.
    if (!aborted) {
      live.refusalFollowUps = 0;
      if (!live.silentPlanTurn) this.#recoverLeakedCalls(live);
      this.#nudgeStalePlan(live, turn);
      this.#afterTurnHooks(live, turn);
      setTimeout(() => void this.#drainQueue(live), 0).unref?.();
    }
  }

  /** Hooks on a finished turn (nothing waits on them), and the Copilot follow-up a hook asked for. */
  #afterTurnHooks(live: LiveSession, turn: TurnRecord | null): void {
    const record = live.record;
    const followUp = live.hookFollowUp ?? [];
    live.hookFollowUp = [];
    if (followUp.length) this.#sendFollowUp(record.id, followUp, false);
    if (!this.#hooks || record.hookRun) return;
    const reply = live.silentPlanTurn ? record.lastResult ?? '' : live.lastText;
    if (!live.silentPlanTurn) {
      const turnMinutes = turn ? turn.durationMs / 60_000 : 0;
      this.#fireHooksLater(record, { trigger: 'after-agent-output', prompt: live.lastPrompt, reply, text: reply, turnMinutes });
      if (record.openspec) this.#fireHooksLater(record, { trigger: 'openspec-after-step', step: record.openspec.stage ?? '', change: record.openspec.change, reply, text: reply });
    }
    const session = this.#hookSession(record);
    if (session) this.#hooks.idleStart(session, reply);
  }

  /**
   * Tool calls the model wrote into its last reply as text instead of calling them. Next steps are checked before
   * settlement, so a written-out call cannot count or create buttons. Other leaked calls get one follow-up.
   */
  #recoverLeakedCalls(live: LiveSession): void {
    const missed = findLeakedToolCalls(live.lastText).map((call) => call.name).filter((name) => name !== 'suggest_next_steps');
    if (!missed.length || live.leakNudged) return;
    live.leakNudged = true;
    const names = [...new Set(missed)].map((name) => `\`${name}\``).join(', ');
    const note = `Your last reply wrote ${names} out as text, so nothing ran and the user saw raw markup instead. `
      + 'Tool calls only work as real tool calls. If you still mean it, make the call now, without repeating your answer.';
    setTimeout(() => {
      this.message(live.record.id, note, [], { from: 'internal' }).catch(() => undefined);
    }, 0).unref?.();
  }

  /**
   * The ways the plan a session shows the user goes out of date that are still caught when a turn ends — one follow-up
   * through the queue, never for a preset without the plan tools and never after a stopped turn:
   * - it changed the goal and left the old steps open (PlanWatch: one per changed goal);
   * - a persistent lead session did work and left todo steps open without touching the list, at most once per prompt.
   * Not caught any more: a turn that did work with no plan at all, or under a finished one. A list invented after the work
   * is done helps nobody and costs a model call; the reminder footers (see #planFooter) and the note on the next request
   * (planBeforeRequestNote) cover those without one.
   */
  #nudgeStalePlan(live: LiveSession, turn: TurnRecord | null): void {
    const work = live.turnWork ?? { started: 0, messaged: 0, sincePlan: 0, wrotePlan: false };
    live.turnWork = null;
    if (live.canPlan === false) return;
    const changed = this.#planWatch(live.record.id).nudge(live.meta.plan);
    const stale = live.planNudged || !leadRole(live.record)
      ? null
      : stalePlanNudge(live.meta.plan, {
        toolCalls: Math.max(0, (turn?.toolCalls ?? 0) - (work.nextStepCalls ?? 0)),
        started: work.started,
        messaged: work.messaged,
        sincePlan: work.sincePlan,
        planned: work.wrotePlan && work.sincePlan === 0,
      });
    const nudge = changed ?? stale;
    if (!nudge) return;
    if (stale) live.planNudged = true;
    (live.planReminders ??= []).push(nudge);
  }

  #planWatch(sessionId: string): PlanWatch {
    let watch = this.#planWatches.get(sessionId);
    if (!watch) this.#planWatches.set(sessionId, (watch = new PlanWatch()));
    return watch;
  }

  /**
   * A set_goal, todo_write or todo_tick: the plan is current again, and the turn's count since the plan restarts. A plan
   * follow-up still queued (a Copilot mid-turn reminder, the end-of-turn nudge) described the plan before this write, so
   * it is dropped: the agent acted on the plan, and asking again would only spend a turn on a list that is current.
   */
  #planWritten(sessionId: string): void {
    const live = this.#live.get(sessionId);
    if (live?.planReminders?.length) live.planReminders = [];
    const work = live?.turnWork;
    if (work) {
      work.sincePlan = 0;
      work.sinceFooter = 0;
      work.wrotePlan = true;
    }
  }

  /** The agent itself wrote the plan: the CLI's `todos` table no longer overrides it. */
  #markDirectPlan(sessionId: string): void {
    const live = this.#live.get(sessionId);
    if (live) live.directPlan = true;
  }

  /**
   * Copilot's `sql` tool wrote its own `todos` table: show those rows in the header the way todo_write would, unless the
   * agent has written the plan itself (then its list is the truth). Statements it cannot read change nothing.
   */
  #mirrorSqlTodos(live: LiveSession, query: unknown): void {
    if (typeof query !== 'string' || live.directPlan || live.canPlan === false || !/\btodos\b/i.test(query)) return;
    const rows = new Map(live.sqlTodos ?? []);
    if (!applyTodoSql(query, rows)) return;
    live.sqlTodos = rows;
    this.writeTodos(live.record.id, [...rows.values()]);
  }

  /** Records what the running turn did, for the plan reminders (when it ends, and while it runs). */
  #markWork(sessionId: string, kind: 'started' | 'messaged'): void {
    const work = this.#live.get(sessionId)?.turnWork;
    if (!work) return;
    if (kind === 'started') work.started += 1;
    else work.messaged += 1;
  }

  /**
   * A tool call started: the turn's clock counts it, and the plan counters say how far the turn has run since it last
   * wrote the plan. A plan tool is not counted — it restarts the count itself when it writes (see #planWritten); that
   * includes the engine's own tools as the Copilot CLI names them (`howlness-todo_write`).
   */
  #toolStarted(live: LiveSession, name: string): void {
    live.turn?.toolStart();
    if (!isBookkeepingTool(name)) {
      live.lastReply = undefined;
      live.standingReplyId = undefined;
    }
    const work = live.turnWork;
    if (!work || PLAN_TOOLS.has(name) || PLAN_TOOLS.has(ownMcpToolName(name) ?? '')) return;
    if (name === 'suggest_next_steps' || ownMcpToolName(name) === 'suggest_next_steps') {
      work.nextStepCalls = (work.nextStepCalls ?? 0) + 1;
      return;
    }
    work.sincePlan += 1;
    work.sinceFooter = (work.sinceFooter ?? 0) + 1;
  }

  /**
   * The mid-turn plan reminder: a one-line footer for the result of a tool the agent just ran, once
   * PLAN_REMINDER_TOOL_CALLS tools have run since the plan was last written or the footer last shown, and again every
   * PLAN_REMINDER_TOOL_CALLS after that. It rides on a result the model reads anyway — no steering, no turn of its own,
   * no extra request — on PI (through the tool_result hook) and on Copilot (through the engine's MCP answers).
   */
  #planFooter(sessionId: string, toolName: string): string | null {
    const live = this.#live.get(sessionId);
    const work = live?.turnWork;
    const tool = ownMcpToolName(toolName) ?? toolName;
    if (PLAN_TOOLS.has(tool) || tool === 'suggest_next_steps') return null;
    if (!live || !work || live.silentPlanTurn || live.canPlan === false) return null;
    if ((work.sinceFooter ?? 0) < PLAN_REMINDER_TOOL_CALLS) return null;
    const reminder = planReminder(live.meta.plan);
    if (!reminder) return null;
    work.sinceFooter = 0;
    return `\n\n${reminder}`;
  }

  /**
   * A provider error that looks transient (a dropped connection, a 5xx, a 429) is retried inside the same turn after an
   * exponential backoff with jitter, on top of PI's own retries. Never for authentication, context length or a stop.
   * Returns whether a retry is now pending; after the last one the caller fails the turn as before.
   */
  #retryTransient(live: LiveSession, reason: string): boolean {
    const max = this.#resilience().transientRetries;
    const attempt = (live.transientAttempts ?? 0) + 1;
    if (!live.session || live.record.backend === 'copilot' || !isTransientError(reason) || attempt > max) return false;
    live.transientAttempts = attempt;
    const wait = backoffMs(attempt);
    live.turn?.retry(`engine retry ${attempt}/${max} in ${Math.round(wait / 1000)}s: ${reason}`);
    const sessionId = live.record.id;
    this.#hub.publish({
      type: 'notice',
      sessionId,
      level: 'warn',
      text: `Temporary provider error (${oneLine(reason, 140)}). Retrying in ${Math.max(1, Math.round(wait / 1000))} s (attempt ${attempt}/${max}).`,
    });
    this.#publishSummary(live.record);
    live.transientTimer = setTimeout(() => {
      live.transientTimer = null;
      if (!live.running || !live.session) return;
      this.#publishSummary(live.record);
      live.providerError = null;
      live.session.prompt(transientNote(reason), { expandPromptTemplates: false, source: 'interactive' })
        .catch((error: unknown) => this.#failRun(live, error));
    }, wait);
    live.transientTimer.unref?.();
    return true;
  }

  #clearTransient(live: LiveSession): void {
    if (live.transientTimer) clearTimeout(live.transientTimer);
    live.transientTimer = null;
  }

  #failRun(live: LiveSession, error: unknown): void {
    if (!live.running && !live.settleResolve) return;
    this.#withdrawInbox(live);
    this.#withdrawSteers(live, true);
    this.#clearTransient(live);
    live.pendingReply = undefined;
    live.lastReply = undefined;
    live.finalReplyId = undefined;
    live.hookSettling = false;
    const message = error instanceof Error ? error.message : String(error);
    const runId = live.runId ?? '';
    live.running = false;
    live.runId = null;
    this.#endTurn(live, 'error', message);
    live.questions.clear();
    live.secrets.clear();
    live.approvals.clear();
    this.#settleWaiting(live.record, live.meta, nowIso());
    live.record.state = 'error';
    live.record.updatedAt = nowIso();
    live.record.lastTurnEndedAt = live.record.updatedAt;
    this.#save();
    this.#timeline.append(live.record.id, {
      kind: 'error',
      id: timelineItemId('err'),
      at: nowIso(),
      text: message,
    });
    this.#hub.publish({
      type: 'run.end', sessionId: live.record.id, runId, reason: 'error', error: message,
      ...(live.silentPlanTurn || live.record.hookRun ? { quiet: true } : {}),
    });
    this.#flushRefusalNotices(live, !isRefusedTurnError(message));
    // A hidden hook run (Auto approval, `Hook · …`) is not a session the user can open: its failure stays in its own log.
    if (!live.record.hookRun) this.#hub.publish({ type: 'notice', sessionId: live.record.id, level: 'error', text: message });
    this.#publishSummary(live.record);
    const reject = live.settleReject;
    live.settleResolve = null;
    live.settleReject = null;
    reject?.(error);
    this.#fireHooksLater(live.record, { trigger: 'error', error: message, text: message });
    if (live.meta.inbox.length && !live.stopBy) setTimeout(() => void this.#deliverInbox(live.record), 0).unref?.();
  }

  /**
   * Stops the running turn. `by` says who asked: a Stop the user pressed, or the Apply now pill, which stops the turn
   * only to put the settings picked during it in force and continue the work at once. The session records which, so
   * the thread draws a deliberate interruption as exactly that and a turn the engine lost as itself.
   */
  async abort(sessionId: string, by: 'user' | 'apply-now' = 'user', continuing = false): Promise<void> {
    const record = this.#records.get(sessionId);
    if (!record) return;
    const live = this.#live.get(sessionId);
    if (live?.starting && !live.running) live.cancelStart = true;
    if (!live) {
      // No turn of this process can be waiting: settle what the stored metadata still says is pending.
      this.#settleWaiting(record, this.#meta(record), nowIso());
      if (record.state === 'needs') {
        record.state = 'interrupted';
        record.stoppedBy = by;
        this.#save();
      }
      this.#publishSummary(record);
      return;
    }
    if (live.interrupting && !continuing) {
      // Stop racing the ACP cancellation revokes the one continuation without cancelling twice.
      live.interrupting.revoked = true;
      return;
    }
    live.stopBy = by;
    // Before the turn stops, or its last step could still pick them up. Apply now goes on with the work, so there they
    // join the turn it starts.
    this.#withdrawSteers(live, by === 'user');
    // A native orchestration run of this session stops with it: its participant children are aborted and the run card
    // settles as stopped with whatever it had.
    for (const run of this.#approachRuns.values()) if (run.sessionId === sessionId) run.controller.abort();
    for (const run of this.#checkRuns.values()) if (run.sessionId === sessionId) run.controller.abort();
    // A Copilot `task` call waiting for its sub-agent stops it with the turn.
    for (const call of live.taskCalls ?? []) call.abort();
    this.#hooks?.cancel(sessionId);
    for (const [, pending] of live.questions) {
      pending.resolve({ text: 'The user dismissed the question and stopped the turn.', images: [] });
    }
    live.questions.clear();
    for (const [, pending] of live.secrets) {
      pending.resolve({ text: 'The user dismissed the secret request and stopped the turn.' });
    }
    live.secrets.clear();
    for (const [, pending] of live.approvals) {
      pending.resolve('deny');
    }
    live.approvals.clear();
    // Stopping the turn settles everything it was waiting on, so the session stops
    // reading as "needs an answer" and the cards lose their dead answer controls.
    this.#settleWaiting(live.record, live.meta, nowIso());
    this.#clearTransient(live);
    const wasRunning = live.running;
    const runId = live.runId ?? '';
    const prompt = live.lastPrompt;
    if (live.copilot) {
      // ACP has no mid-turn injection: stop the wire turn, then keep the cancelled
      // bubble the user can edit-and-resend.
      live.copilot.cancel();
      await live.copilot.whenIdle(8_000);
    } else {
      await live.session!.abort().catch(() => undefined);
    }
    // The turn the user stopped stays in the thread as a cancelled message they can resend or delete.
    if (wasRunning && (prompt || live.lastQuotes.length) && !live.silentPlanTurn) {
      this.#timeline.append(live.record.id, {
        kind: 'cancelled',
        id: timelineItemId('cx'),
        at: nowIso(),
        text: prompt,
        runId,
        attachments: live.lastAttachments.length ? live.lastAttachments : undefined,
        quotes: live.lastQuotes.length ? live.lastQuotes : undefined,
      });
      this.#hub.publish({ type: 'message.cancelled', sessionId: live.record.id, runId, text: prompt });
    }
    live.lastPrompt = '';
    if (!wasRunning) {
      // Nothing to stop, but the cards and the session state still had to be settled.
      if (live.record.state === 'needs') live.record.state = 'interrupted';
      this.#save();
      this.#publishSummary(live.record);
    }
    this.#settle(live, true);
  }

  /** Marks the questions and approvals a stopped (or dead) turn was waiting on as settled. */
  #settleWaiting(record: SessionRecord, meta: SessionMeta, at: string): void {
    for (const question of meta.questions.filter((item) => !item.answeredAt && !item.dismissedAt)) {
      question.dismissedAt = at;
      this.#timeline.replace(record.id, { kind: 'question', id: `q_${question.id}`, at: question.createdAt, question });
      this.#hub.publish({ type: 'question.dismissed', sessionId: record.id, questionId: question.id });
    }
    for (const request of meta.secrets.filter((item) => !item.answeredAt && !item.dismissedAt)) {
      request.dismissedAt = at;
      this.#timeline.replace(record.id, { kind: 'secret', id: `s_${request.id}`, at: request.createdAt, request });
      this.#hub.publish({ type: 'secret.dismissed', sessionId: record.id, requestId: request.id });
    }
    for (const approval of meta.approvals.filter((item) => !item.decision)) {
      approval.decision = 'deny';
      this.#timeline.replace(record.id, { kind: 'approval', id: `a_${approval.id}`, at: approval.createdAt, approval });
      this.#hub.publish({ type: 'approval.resolved', sessionId: record.id, approvalId: approval.id, decision: 'deny' });
    }
    this.#settleTools(record.id, at);
    this.#saveMeta(record, meta);
  }

  /**
   * Closes the tool calls a turn that is over left without a result (stopped, failed, killed with the engine):
   * without it the card keeps its spinner and a timer that counts for ever. The duration is frozen at the moment
   * the turn ended.
   */
  #settleTools(sessionId: string, at: string): void {
    const endedAt = Date.parse(at);
    for (const item of this.#timeline.list(sessionId)) {
      if (item.kind !== 'tool' || item.ok !== undefined || item.resultText) continue;
      const durationMs = Math.max(0, (Number.isFinite(endedAt) ? endedAt : Date.now()) - Date.parse(item.at)) || 0;
      const resultText = 'Stopped before it finished.';
      this.#timeline.replace(sessionId, { ...item, ok: false, resultText, durationMs });
      this.#hub.publish({ type: 'tool.end', sessionId, runId: '', callId: item.callId, ok: false, resultText, durationMs });
    }
  }

  /**
   * Applies a model the user deferred from inside a running turn. Failure is reported but
   * never blocks the new prompt: the session keeps its current model.
   */
  async #applyPendingModel(live: LiveSession, reason?: 'apply-now'): Promise<void> {
    const record = live.record;
    const reference = record.pendingModel;
    if (!reference) return;
    record.pendingModel = null;
    try {
      if (record.backend === 'copilot') {
        const next = this.#copilot.findModel(reference);
        if (!next || !live.copilot) throw new Error(`Model not found: ${reference}`);
        await this.#selectCopilotModel(live, next.id);
        record.contextWindow = next.contextWindow ?? record.contextWindow ?? null;
      } else {
        const model = this.#models.find(reference);
        if (!model || !live.session) throw new Error(`Model not found: ${reference}`);
        const capped = withContextLimit(model, record.contextLimit);
        await live.session.setModel(capped as never);
        record.contextWindow = (capped as { contextWindow?: number }).contextWindow ?? record.contextWindow ?? null;
      }
      const previous = record.model;
      record.model = reference;
      if (live.settings) live.settings.model = reference;
      if (previous !== reference && reason) this.#appendConfig(record.id, [{ field: 'model', from: previous ?? null, to: reference, applied: true }], reason);
    } catch (error) {
      this.#hub.publish({
        type: 'notice',
        sessionId: record.id,
        level: 'warn',
        text: `The model you picked mid-turn could not be applied: ${messageOf(error)}`,
      });
      record.updatedAt = nowIso();
      this.#save();
      this.#publishSummary(record);
      return;
    }
    record.updatedAt = nowIso();
    this.#save();
    this.#publishSummary(record);
  }

  /**
   * Puts settings picked during a running turn in force: the context size reaches the open
   * session, and the thread records each pick as applied now. Skills and approvals are read
   * when the prompt composes, and the mode is put in force with its tools by `#applyMode`. A persona cannot change under a
   * running turn (an answer to its question gets here too): it stays waiting for the next prompt.
   */
  async #applyPendingConfig(live: LiveSession | undefined, reason?: 'apply-now'): Promise<void> {
    if (!live) return;
    const record = live.record;
    const all = record.pendingConfig ?? [];
    const waiting = live.running ? all.filter((change) => change.field === 'preset') : [];
    const pending = all.filter((change) => !waiting.includes(change));
    if (pending.length === 0) return;
    if (pending.some((change) => change.field === 'context')) {
      const failure = await this.#applyContextNow(live);
      if (failure) {
        this.#hub.publish({ type: 'notice', sessionId: record.id, level: 'warn', text: `The new context size could not be applied: ${failure}` });
      }
    }
    record.pendingConfig = waiting.length ? waiting : null;
    if (!waiting.length) record.pendingSince = null;
    // Only a deliberate Apply now shows in the thread; at a prompt start the picks simply take effect.
    if (reason) this.#appendConfig(record.id, pending.map((change) => ({ ...change, applied: true })), reason);
    record.updatedAt = nowIso();
    this.#save();
    this.#publishSummary(record);
  }

  /** The thread a recap is written from: a rollover's stops at its divider, so the prompt being sent is not told twice. */
  #recapItems(sessionId: string, reason: string): TimelineItem[] {
    const items = this.#timeline.list(sessionId);
    if (reason !== 'rollover') return items;
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index]!;
      if (item.kind === 'compaction' && item.rollover) return items.slice(0, index);
    }
    return items;
  }

  /** What a rollover recap needs to name what the thread had loaded: the skill history, the skills every prompt re-sends, and the folder. */
  #recapSkills(record: SessionRecord): { skillUses?: SkillUse[]; pickedSkills?: string[]; cwd?: string } {
    // A persistent skill comes back in full with the same prompt, so the recap does not ask the agent to load it again.
    const persistent = persistentSkillNames(record.cwd, record.scopeId, this.#sessionSkills(record));
    return { skillUses: record.skillUses, pickedSkills: [...record.skills, ...persistent, ...this.#recentSkills(record, persistent)], cwd: record.cwd };
  }

  /** Skills the agent read earlier that come back word for word by themselves, latest first, within a size limit. */
  #recentSkills(record: SessionRecord, persistent: string[]): string[] {
    return recentSkillNames(record.cwd, record.scopeId, record.skillUses, [...record.skills, ...persistent, ...(record.unpinnedSkills ?? [])]);
  }

  /**
   * The skill text the next words to the model must carry: a picked skill once per model context (and again when its file
   * changed), and after a compaction or on a fresh context also the persistent and the recently used ones, word for word.
   * Marks them as told.
   */
  #skillsText(record: SessionRecord): string {
    const fresh = !!(record.skillsReinject || (record.backend === 'copilot' ? record.copilotRecap : record.piRecap));
    const sent = fresh ? {} : record.skillsSent ?? {};
    const hashes = skillHashes(record.cwd, record.skills, record.scopeId);
    const due = Object.keys(hashes).filter((name) => sent[name] !== hashes[name]);
    const known = Object.keys(hashes).filter((name) => !due.includes(name));
    const parts = [forceSkillPrompt(record.cwd, due, record.scopeId)];
    if (known.length) parts.push(`<skills_in_force>${known.join(', ')}: chosen for this session, with their instructions given earlier in this conversation. Keep following them.</skills_in_force>`);
    if (fresh) {
      const persistent = persistentSkillNames(record.cwd, record.scopeId, this.#sessionSkills(record));
      parts.push(persistentSkillPrompt(record.cwd, persistent, record.scopeId));
      parts.push(restoredSkillPrompt(record.cwd, this.#recentSkills(record, persistent), record.scopeId));
    }
    if (fresh || due.length) {
      record.skillsReinject = undefined;
      record.skillsSent = hashes;
      this.#save();
    }
    return parts.filter(Boolean).join('\n\n');
  }

  /**
   * PI compacted in the middle of a turn: the skills go back in before its next model call instead of waiting for the
   * user's next message. (The Copilot CLI cannot be steered: there they ride on the next result of our own tools.)
   */
  #restoreSkillsMidTurn(record: SessionRecord): void {
    const live = this.#live.get(record.id);
    if (!live?.session || !live.running || !live.session.isStreaming) return;
    const content = this.#skillsText(record);
    if (!content) return;
    live.session.sendCustomMessage({ customType: 'skills-restored', content, display: false }, { deliverAs: 'steer' }).catch(() => {
      record.skillsReinject = true;
      this.#save();
    });
  }

  #sessionSkills(record: SessionRecord): { pinned?: string[]; unpinned?: string[]; uses?: SkillUse[]; picked?: string[] } {
    return { pinned: record.pinnedSkills, unpinned: record.unpinnedSkills, uses: record.skillUses, picked: record.skills };
  }

  /**
   * Smart compact (ADR-0096): before a prompt, when the session has grown enough for a fresh context to cost less than
   * going on (see `rolloverReason`), the model's conversation starts over. Nothing is summarised by a model: the next
   * prompt carries a recap of the chat as words (see `rolloverRecap`), the thread keeps every message and gets one divider,
   * and the session's spend carries over. Never during a turn, and never for a prompt howlness wrote itself.
   */
  async #rolloverIfDue(live: LiveSession, from: MessageOrigin | undefined, retry: boolean): Promise<void> {
    const { record } = live;
    const hasThread = live.copilot ? record.copilotGreeted === true && !record.copilotRecap : !!live.session && !record.piRecap;
    if (!hasThread) return;
    const tokens = record.contextTokens ?? 0;
    const cache = live.copilot ? readSessionCache(record.copilotSessionId) : null;
    const reason = rolloverReason({
      smartCompact: record.smartCompact,
      excluded: !!record.parentId || !!record.hookRun || !!record.sideOf,
      // What a trim frees by itself is no reason to start over.
      contextTokens: tokens - (live.trimSpare ?? 0),
      baseTokens: cache?.base ?? record.contextBase ?? null,
      contextWindow: record.contextWindow ?? null,
      cacheExpiresAt: cache?.expiresAt ?? null,
      cacheMs: cacheLifetime(record.model),
      lastTurnEndedAt: record.lastTurnEndedAt ?? null,
      hasReply: this.#timeline.list(record.id).some((item) => item.kind === 'assistant'),
      internal: retry || live.silentPlanTurn === true || from === 'internal',
      now: Date.now(),
    });
    if (!reason) return;
    if (record.cwd && !fs.existsSync(record.cwd)) return;
    try {
      if (live.copilot) await this.#rolloverCopilot(live);
      else await this.#rolloverPi(live);
    } catch (error) {
      // The old context is still open and still works: the prompt goes on it, and the next one tries again.
      console.error(`[session] smart compact skipped for ${record.id}: ${messageOf(error)}`);
      return;
    }
    live.lastContext = undefined;
    live.lastWorkspace = undefined;
    live.lastApprovals = undefined;
    live.promptsSinceGuidance = 0;
    // The fresh thread never saw an earlier mode, so the next prompt announces the current one as if it were the first.
    record.modeAnnounced = undefined;
    record.updatedAt = nowIso();
    record.contextBase = undefined;
    record.trimmedThrough = undefined;
    live.trimSpare = undefined;
    const item: TimelineItem = { kind: 'compaction', id: timelineItemId('c'), at: nowIso(), rollover: true, reason, tokensBefore: tokens };
    live.rolloverItemId = item.id;
    this.#timeline.append(record.id, item);
    this.#hub.publish({ type: 'timeline.item', sessionId: record.id, item });
    // The meter shows the fresh context at once instead of the size it left behind.
    this.#setContext(record, 0, record.contextWindow ?? null);
    this.#publishSummary(record);
  }

  /** A new CLI conversation next to the old one, which closes once the new one is bound: a failure leaves the old one untouched. */
  async #rolloverCopilot(live: LiveSession): Promise<void> {
    const { record } = live;
    const old = live.copilot!;
    const oldId = record.copilotSessionId ?? null;
    // What the old conversation spent is folded into the session's total, which the new one's log starts again from zero.
    this.#costs.copilot(record);
    this.#refreshCredits(record);
    const creditsBefore = record.credits ?? 0;
    const liveRef: { current: LiveSession | null } = { current: null };
    const early: CopilotEvent[] = [];
    record.copilotSessionId = null;
    let session: CopilotSession;
    try {
      session = await this.#connectCopilot(record, liveRef, this.#copilotModel(record.model), early);
    } catch (error) {
      record.copilotSessionId = oldId;
      throw error;
    }
    await this.#copilot.closeSession(old.id).catch(() => undefined);
    live.copilot = session;
    liveRef.current = live;
    record.copilotCreditsBefore = creditsBefore;
    record.copilotSessionId = session.id;
    record.copilotGreeted = false;
    record.copilotRecap = true;
    record.copilotRecapReason = 'rollover';
    record.copilotRewound = false;
    for (const event of early.splice(0)) this.#onCopilotEvent(live, event);
    Object.assign(record, session.contextSelection());
    const actualModel = session.currentModelId();
    if (actualModel) record.model = `copilot/${actualModel}`;
    const catalogModel = actualModel ? session.catalog().models.find((entry) => entry.id === actualModel) : null;
    record.contextWindow = windowOf(this.#copilot.findModel?.(actualModel) ?? catalogModel, record.contextTier) ?? record.contextWindow ?? null;
    this.#save();
  }

  /** PI opens a new conversation file in the same live session; the old file stays on disk. */
  async #rolloverPi(live: LiveSession): Promise<void> {
    const { record } = live;
    const oldFile = record.piFile ?? null;
    record.piFile = null;
    try {
      await this.#open(record, this.#presetFor(record), this.#models.find(record.model), live);
    } catch (error) {
      record.piFile = oldFile;
      throw error;
    }
    record.piRecap = true;
    record.piRecapReason = 'rollover';
    this.#save();
  }

  /**
   * Puts the picked mode in force before a prompt. PI gets its tools and guidance rebuilt by opening it again on the
   * same conversation; the Copilot CLI gets a new session on the same conversation with the MCP tool list its mode
   * allows, and hears the instructions again with this prompt. When it cannot reopen, the session stays on the mode it
   * had and says so.
   */
  async #applyMode(live: LiveSession): Promise<void> {
    const record = live.record;
    const mode = parseSessionMode(record.mode) ?? DEFAULT_SESSION_MODE;
    if (live.mode === mode) return;
    if (live.copilot) {
      try {
        await this.#reopenCopilot(live, mode);
      } catch (error) {
        record.mode = live.mode;
        this.#save();
        this.#publishSummary(record);
        this.#hub.publish({ type: 'notice', sessionId: record.id, level: 'warn', text: `The mode could not be changed to ${mode}: ${messageOf(error)}` });
      }
      return;
    }
    const preset = this.#presetFor(record);
    try {
      await this.#open(record, preset, this.#models.find(record.model), live);
    } catch (error) {
      record.mode = live.mode;
      this.#save();
      this.#publishSummary(record);
      this.#hub.publish({ type: 'notice', sessionId: record.id, level: 'warn', text: `The mode could not be changed to ${mode}: ${messageOf(error)}` });
    }
  }

  async #selectCopilotModel(live: LiveSession, id: string): Promise<void> {
    const session = live.copilot;
    if (!session) throw new Error('The Copilot session is not open.');
    const { record } = live;
    const model = 'copilot/' + id;
    const thinking = modelThinking(model, record.thinking);
    if (id === 'fusion' && session.fusionTier !== thinking) {
      const prior = { model: record.model, thinking: record.thinking };
      Object.assign(record, { model, thinking });
      await this.#reopenCopilot(live, live.mode, prior);
      return;
    }
    await session.setModel(id);
    if (id === 'fusion') record.thinking = thinking;
    else if (record.thinking === 'standard') record.thinking = 'medium';
  }

  async #applyFusionTier(live: LiveSession, previous?: string): Promise<void> {
    const { copilot, record } = live;
    if (!copilot?.fusionTier || record.model !== 'copilot/fusion' || copilot.fusionTier === record.thinking) return;
    await this.#reopenCopilot(live, live.mode, { model: record.model, thinking: previous ?? copilot.fusionTier });
  }

  /**
   * Reopens a Copilot session for a mode or Fusion tier switch: the CLI starts a new session on the same conversation so it asks the
   * engine's MCP endpoint for the tool list again (autopilot has no capability card). The greeting is repeated so the
   * instructions match the tools it now has.
   */
  async #reopenCopilot(live: LiveSession, mode: SessionMode, prior?: { model: SessionRecord['model']; thinking: string }): Promise<void> {
    const record = live.record;
    const previousId = record.copilotSessionId ?? null;
    const old = live.copilot;
    // The CLI has no state to load until the first prompt.
    if (old?.hasHistory === false) record.copilotSessionId = null;
    if (old) await this.#copilot.closeSession(old.id).catch(() => undefined);
    // Events wait until the new session is bound, so none reaches the closed one.
    const liveRef: { current: LiveSession | null } = { current: null };
    const early: CopilotEvent[] = [];
    let session: CopilotSession;
    try {
      session = await this.#connectCopilot(record, liveRef, this.#copilotModel(record.model), early);
    } catch (error) {
      // The old CLI session is closed already: open one with the mode it had, so the chat can go on.
      record.mode = live.mode;
      if (prior) Object.assign(record, prior);
      const restoredEarly: CopilotEvent[] = [];
      const restored = await this.#connectCopilot(record, liveRef, this.#copilotModel(record.model), restoredEarly).catch(() => null);
      live.copilot = restored;
      if (restored) {
        liveRef.current = live;
        for (const event of restoredEarly.splice(0)) this.#onCopilotEvent(live, event);
        if (old?.hasHistory !== false && previousId && restored.id !== previousId) {
          record.copilotGreeted = false;
          record.copilotRecap = true;
          record.copilotRecapReason = 'lost';
          record.copilotCreditsBefore = record.credits ?? 0;
        }
        record.copilotSessionId = restored.id;
        Object.assign(record, restored.contextSelection());
        const actualModel = restored.currentModelId();
        if (actualModel) record.model = `copilot/${actualModel}`;
        const catalogModel = actualModel ? restored.catalog().models.find((entry) => entry.id === actualModel) : null;
        record.contextWindow = windowOf(this.#copilot.findModel?.(actualModel) ?? catalogModel, record.contextTier) ?? record.contextWindow ?? null;
      }
      this.#save();
      throw error;
    }
    live.copilot = session;
    live.mode = mode;
    liveRef.current = live;
    if (old?.hasHistory !== false && previousId && session.id !== previousId) {
      record.copilotGreeted = false;
      record.copilotRecap = true;
      record.copilotRecapReason = 'lost';
      record.copilotCreditsBefore = record.credits ?? 0;
    } else if (!prior) {
      // Same conversation, new mode: send the harness instructions for the tools it has now again.
      record.copilotGreeted = false;
    }
    record.copilotSessionId = session.id;
    for (const event of early.splice(0)) this.#onCopilotEvent(live, event);
    Object.assign(record, session.contextSelection());
    const actualModel = session.currentModelId();
    if (actualModel) record.model = `copilot/${actualModel}`;
    const catalogModel = actualModel ? session.catalog().models.find((entry) => entry.id === actualModel) : null;
    record.contextWindow = windowOf(this.#copilot.findModel?.(actualModel) ?? catalogModel, record.contextTier) ?? record.contextWindow ?? null;
    this.#save();
  }

  /**
   * Puts the picked persona in force before a prompt, when it is not the one the session is open with. PI is opened again
   * on the same conversation with the new persona's prompt and tools; the Copilot CLI hears the new instructions with this
   * prompt. When PI cannot open, the session stays on the persona it has and says so.
   */
  async #applyPersona(live: LiveSession): Promise<void> {
    const record = live.record;
    const preset = this.#presetFor(record);
    if (live.copilot) {
      live.presetId = preset.id;
      live.canPlan = canPlanWith(preset);
      // Judged by what the CLI heard, not by the open session: a restart opens it on the new persona without telling it.
      if (record.copilotPersona && record.copilotPersona !== preset.id) record.copilotGreeted = false;
      return;
    }
    if (preset.id === live.presetId) return;
    try {
      await this.#open(record, preset, this.#models.find(record.model), live);
    } catch (error) {
      record.presetId = live.presetId;
      this.#save();
      this.#publishSummary(record);
      this.#hub.publish({ type: 'notice', sessionId: record.id, level: 'warn', text: `The persona could not be changed to ${preset.name}: ${messageOf(error)}` });
    }
  }

  /** Pushes the recorded context size onto the open session; the reason when it cannot. */
  async #applyContextNow(live: LiveSession): Promise<string | null> {
    const record = live.record;
    try {
      if (record.backend === 'copilot') {
        if (!live.copilot) return 'the Copilot session is not open';
        await live.copilot.setContextTier(record.contextTier ?? 'default');
      } else {
        if (!live.session) return 'the PI session is not open';
        const model = this.#models.find(record.model);
        if (!model) return `Model not found: ${record.model ?? 'none'}`;
        const capped = withContextLimit(model, record.contextLimit);
        await live.session.setModel(capped as never);
        live.session.settingsManager.applyOverrides({
          compaction: { reserveTokens: record.contextLimit == null ? 16_384 : Math.min(16_384, Math.floor(record.contextLimit / 4)) },
        });
      }
    } catch (error) {
      return messageOf(error);
    }
    if (live.settings) {
      live.settings.contextLimit = record.contextLimit ?? null;
      live.settings.contextTier = record.contextTier ?? null;
    }
    return null;
  }

  async #composePrompt(
    live: LiveSession,
    text: string,
    attachments: AttachmentRef[],
    quotes?: SentQuote[],
    note?: string,
    /** The turn already has the skills and the mode; a secret is named again only when the message uses it. */
    midTask = false,
  ): Promise<string> {
    const parts: string[] = [];
    const record = live.record;
    if (!midTask) {
      const skills = this.#skillsText(record);
      if (skills) parts.push(skills);
      // Composed per turn, so a mode picked mid-session applies from the next message.
      const mode = parseSessionMode(record.mode) ?? DEFAULT_SESSION_MODE;
      // Normal mode's adversarial text names ask_user: only for a session a person is working with and whose agent has
      // the tool.
      const tools = this.#presetFor(record).tools;
      const asks = !this.#headless && askCardsAllowed(record.mode) && !unattendedSession(record) && (!tools?.length || tools.includes('ask_user'));
      const guidance = modeGuidance(mode, record.modeAnnounced, asks);
      if (guidance) parts.push(guidance);
      if (record.modeAnnounced !== mode) {
        record.modeAnnounced = mode;
        this.#save();
      }
    }
    const quoted = quotesPrompt(quotes, !text.trim());
    if (quoted) parts.push(quoted);
    if (note) parts.push(note);
    // The names are composed per turn, so a secret the user adds mid-session is
    // known to the agent without restarting anything.
    const secretNames = this.#secrets.names(record.scopeId).filter((name) => !midTask || text.includes(name));
    if (secretNames.length) parts.push(secretsGuidance(secretNames, !this.#headless && askCardsAllowed(record.mode)));
    parts.push(await withReferenceTable(text, this.refSources(record.scopeId, record.cwd, record.id), numberedAttachments(attachments)));
    const files = await this.#attachmentsText(attachments);
    if (files) parts.push(`\n\n<attached_files>\n${files}\n</attached_files>`);
    return parts.filter(Boolean).join('\n\n');
  }

  /** The text of every non-image attachment, formatted for the model. */
  /**
   * Branch and dirtiness of the session folder; null when it is not a git checkout. The default branch is not asked
   * for: this is one git process per turn already, and the line says nothing about it.
   */
  async #repoContext(record: SessionRecord): Promise<RepoContext | null> {
    try {
      const status = await repoStatus(record.cwd, { defaultBranch: null });
      if (!status.branch) return null;
      return { branch: status.branch, changed: status.changed, detached: status.detached, worktree: record.worktree ?? null };
    } catch {
      return null;
    }
  }

  /**
   * Gives each attachment its number in this session. A number the page already holds (it uploaded to this session, or
   * numbered a new session's draft 1, 2, …) is kept when it is free; otherwise the next free one is taken, and the
   * tokens in `text` follow the change. The same attachment keeps its number across prompts.
   */
  numberAttachments(sessionId: string, attachments: AttachmentRef[], text = ''): { attachments: AttachmentRef[]; text: string } {
    if (attachments.length === 0) return { attachments, text };
    const record = this.#records.get(sessionId);
    if (!record) return { attachments, text };
    const meta = this.#meta(record);
    const numbers = meta.attachmentNumbers;
    const taken = new Set(Object.values(numbers));
    const renumbered = new Map<string, string>();
    let changed = false;
    const next = () => {
      let n = taken.size ? Math.max(...taken) + 1 : 1;
      while (taken.has(n)) n += 1;
      return n;
    };
    const out = attachments.map((attachment) => {
      let number = numbers[attachment.id];
      if (!number) {
        number = attachment.number && Number.isInteger(attachment.number) && attachment.number > 0 && !taken.has(attachment.number) ? attachment.number : next();
        numbers[attachment.id] = number;
        taken.add(number);
        changed = true;
      }
      if (attachment.number && attachment.number !== number) renumbered.set(String(attachment.number), String(number));
      return attachment.number === number ? attachment : { ...attachment, number };
    });
    if (changed) this.#saveMeta(record, meta);
    const fixed = renumbered.size && text ? mapRefs(text, (ref) => (ref.kind === 'att' && renumbered.has(ref.id) ? { kind: 'att', id: renumbered.get(ref.id)! } : null)) : text;
    return { attachments: out, text: fixed };
  }

  /**
   * The files a delegation points at (`⟦att:N⟧`), resolved in the session that writes it, so the receiver gets them as
   * its own attachments instead of a number that means nothing there. Only attachments this session holds, that are
   * still stored, go to a session of the same workspace, at most `MAX_FORWARDED_ATTACHMENTS` of them. A reference that
   * cannot go is replaced in the text by a plain sentence saying why (never left as a number the receiver could read as
   * one of its own) and listed in `notes` for the sender. The files keep their numbers here; the receiver's
   * `numberAttachments` renumbers on a collision. Text without an attachment reference comes back untouched.
   */
  #forwardAttachments(source: SessionRecord, text: string, targetScopeId: string, notes?: string[]): { text: string; attachments: AttachmentRef[] } {
    if (!extractRefs(text).some((ref) => ref.kind === 'att')) return { text, attachments: [] };
    const idOfNumber = new Map(Object.entries(this.#meta(source).attachmentNumbers).map(([id, number]) => [String(number), id]));
    const group = workspaceOf(this.#scopes, source.scopeId);
    const sameWorkspace = source.scopeId === targetScopeId || (!!group && workspaceOf(this.#scopes, targetScopeId)?.id === group.id);
    const sent: AttachmentRef[] = [];
    const kept = new Set<string>();
    const refused = new Map<string, string>();
    for (const ref of extractRefs(text)) {
      if (ref.kind !== 'att') continue;
      const id = idOfNumber.get(ref.id);
      const stored = id ? this.#attachments.get(id) : null;
      const why = !id ? 'the sending session has no such attachment'
        : !stored ? 'the file is no longer stored'
          : !sameWorkspace ? 'the receiving session is in another workspace'
            : sent.length >= MAX_FORWARDED_ATTACHMENTS ? `at most ${MAX_FORWARDED_ATTACHMENTS} files go with one message`
              : null;
      if (why || !stored) {
        refused.set(ref.id, why ?? 'the file is no longer stored');
        continue;
      }
      kept.add(ref.id);
      sent.push({
        id: stored.id, name: stored.name, mime: stored.mime, size: stored.size, kind: stored.kind, number: Number(ref.id),
        ...(stored.extractedChars !== undefined ? { extractedChars: stored.extractedChars } : {}),
      });
    }
    for (const attachment of sent) notes?.push(`Attachment #${attachment.number} (${attachment.name}) went with the message.`);
    for (const [number, why] of refused) notes?.push(`Attachment #${number} was not sent: ${why}.`);
    if (!refused.size) return { text, attachments: sent };
    const fixed = serializePrompt(parsePrompt(text).map((segment) => (segment.type === 'ref' && segment.ref.kind === 'att' && refused.has(segment.ref.id)
      ? { type: 'text' as const, text: `[attachment #${segment.ref.id} was not sent: ${refused.get(segment.ref.id)}]` }
      : segment)));
    return { text: fixed, attachments: sent };
  }

  /** The lookups references resolve against: this session's (or a new session's) folder and what howlness knows. */
  refSources(scopeId: string, cwd: string, sessionId: string | null): RefSources {
    const scope = this.#scopes.get(scopeId);
    const numbers = sessionId ? this.#meta(this.#records.get(sessionId) ?? ({ id: sessionId } as SessionRecord)).attachmentNumbers : {};
    return folderRefSources(cwd || scope?.path || '', {
      attachments: () => Object.entries(numbers).flatMap(([id, number]): RefAttachment[] => {
        const stored = this.#attachments.get(id);
        return stored ? [{ id, number, name: stored.name, kind: stored.kind, mime: stored.mime, size: stored.size }] : [];
      }).sort((a, b) => a.number - b.number),
      sessions: () => [...this.#records.values()]
        .filter((item) => item.scopeId === scopeId && !item.archivedAt && !item.parentId)
        .sort((x, y) => (y.updatedAt ?? '').localeCompare(x.updatedAt ?? ''))
        .map((item) => ({ id: item.id, title: sessionLabel(item), state: this.#live.get(item.id)?.running ? 'running' : item.state, scope: scope?.label ?? scopeId })),
      session: (id) => {
        const item = this.#records.get(id);
        if (!item) return null;
        const own = this.#scopes.get(item.scopeId);
        return { id: item.id, title: sessionLabel(item), state: item.archivedAt ? 'archived' : this.#live.get(item.id)?.running ? 'running' : item.state, scope: own?.label ?? item.scopeId };
      },
      workspaces: () => this.#scopes.list().map((item) => ({ id: item.id, label: item.label, path: item.path })),
      artifacts: () => this.#artifacts.list(scopeId).artifacts.map((item) => ({ id: item.id, title: item.title, kind: item.kind, size: item.size })),
      agents: () => listAgents(cwd || scope?.path || '', scopeId)
        .filter((item) => !item.hidden && !item.disabled)
        .map((item) => ({ id: item.id, name: item.name, description: item.description })),
      skills: () => listSkills(cwd || scope?.path || '', scopeId)
        .filter((skill) => !skill.disabled)
        .map((skill) => ({ name: skill.name, description: skill.description })),
      models: () => this.#refModels(),
      hooks: () => (this.#hooks?.store.active() ?? []).map((hook) => ({ id: hook.id, name: hook.name, description: hook.description ?? '', enabled: hook.enabled })),
      // Names only: `SecretStore.list` never hands out a value, and nothing below adds one.
      secrets: () => this.#secrets.list(scopeId).map((item) => ({ name: item.name, updatedAt: item.updatedAt, ...(item.shared ? { shared: true } : {}) })),
    }, [cwd, scope?.path].filter((item): item is string => !!item));
  }

  /** Every model a prompt can name, by the reference `start_session` takes, with what tells them apart. */
  #refModels(): Array<{ id: string; name: string; detail?: string }> {
    const detail = (model: ModelInfo, ...extra: Array<string | null | undefined>): string => [
      ...extra,
      model.reasoning ? 'reasoning' : null,
      model.contextWindow ? `${Math.round(model.contextWindow / 1000)}k context` : null,
    ].filter(Boolean).join(' · ');
    const pi = this.#models.cached().map((model) => ({ id: `${model.provider}/${model.id}`, name: model.name || model.id, detail: detail(model, model.provider) }));
    const copilot = this.#copilot.cachedModels().map((model) => ({ id: `copilot/${model.id}`, name: model.name || model.id, detail: detail(model, 'Copilot', model.copilotUsage) }));
    return [...pi, ...copilot];
  }

  /** What the references of a prompt point at now (the composer's chips and hover cards). */
  async resolveRefs(scopeId: string, sessionId: string | null, refs: PromptRef[]): Promise<RefInfo[]> {
    const record = sessionId ? this.#records.get(sessionId) : undefined;
    const scope = this.#scopes.get(scopeId);
    if (!record && !scope) throw fail('scope not found', 404);
    return resolveRefs(refs.slice(0, 60), this.refSources(scopeId, record?.cwd ?? scope!.path, record?.id ?? null));
  }

  /** What the reference menu offers for the typed query, ranked; `options.attachments` is the unsent draft's. */
  async suggestRefs(scopeId: string, sessionId: string | null, query: string, options: SuggestOptions = {}): Promise<RefCandidate[]> {
    const record = sessionId ? this.#records.get(sessionId) : undefined;
    const scope = this.#scopes.get(scopeId);
    if (!record && !scope) throw fail('scope not found', 404);
    return suggestRefs(this.refSources(scopeId, record?.cwd ?? scope!.path, record?.id ?? null), query, options);
  }

  async #attachmentsText(attachments: AttachmentRef[]): Promise<string> {
    const files: string[] = [];
    for (const attachment of attachments) {
      if (attachment.kind === 'image') continue;
      const content = await this.#attachments.textOf(attachment.id);
      if (content) files.push(`## Attached file${attachment.number ? ` #${attachment.number}` : ''}: ${attachment.name}\n\n${content}`);
    }
    return files.join('\n\n');
  }

  async #imagesOf(attachments: AttachmentRef[]): Promise<Array<{ data: string; mimeType: string }>> {
    const images: Array<{ data: string; mimeType: string }> = [];
    for (const attachment of attachments) {
      if (attachment.kind !== 'image') continue;
      const image = await this.#attachments.imageOf(attachment.id);
      if (image) images.push(image);
    }
    return images;
  }

  #appendUser(
    live: LiveSession,
    text: string,
    attachments: AttachmentRef[],
    from?: MessageOrigin,
    quotes?: SentQuote[],
    sender?: MessageSender,
    clientId?: string,
    inboxId?: string,
    midTask = false,
  ): void {
    const item: TimelineItem = {
      kind: 'user',
      id: inboxId ? inboxTranscriptId(inboxId) : timelineItemId('u'),
      at: nowIso(),
      text,
      attachments: attachments.length ? attachments : undefined,
      quotes: quotes?.length ? quotes : undefined,
      from,
      sender,
      clientId,
      ...(midTask ? { midTask } : {}),
    };
    this.#timeline.append(live.record.id, item, !!inboxId);
    this.#hub.publish({
      type: 'message.user',
      sessionId: live.record.id,
      text,
      from: from ?? null,
      sender: sender ?? null,
      quotes: quotes?.length ? quotes : undefined,
      clientId: clientId ?? null,
      ...(midTask ? { midTask } : {}),
      // The row's files, so every window draws the prompt's `#n` chips: the page that sent it is not the only one
      // showing the thread (a reload, a second window, a prompt that left the queue on another page).
      attachments: attachments.length ? attachments : undefined,
    });
  }

  /**
   * Keeps the agent's reasoning in the transcript as its own item, ahead of the reply it led to. The chat renders it
   * as one quiet folded line; it is never part of the answer text. The live view mirrors this from the reasoning
   * deltas it already holds (`message.end` in the UI store), so no event of its own is published here.
   */
  #appendThinking(live: LiveSession, text: string): void {
    if (live.silentPlanTurn) return;
    const reasoning = text.trim();
    if (!reasoning) return;
    this.#timeline.append(live.record.id, { kind: 'thinking', id: timelineItemId('th'), at: nowIso(), text: reasoning });
  }

  #completeMessage(live: LiveSession, text: string, settings: RequestSettings, usage: RequestUsage | undefined, final: boolean, durationMs?: number): void {
    if (live.silentPlanTurn) return;
    const item: Extract<TimelineItem, { kind: 'assistant' }> = {
      kind: 'assistant', id: timelineItemId('a'), at: nowIso(), text,
      model: live.record.model ?? undefined, settings, usage,
      ...(durationMs !== undefined ? { durationMs } : {}),
    };
    const quietFinal = text.trim() === QUIET_REPLY;
    if (final && quietFinal) live.quietFinal = true;
    // A real request cannot be completed by the quiet reply when nothing else was answered: keep it out of the
    // thread and let `#settle` ask for the real answer (`#askForMissingAnswer`).
    if (final && quietFinal && this.#mustAnswer(live) && !this.#hasVisibleAnswer(live)) {
      live.lastText = '';
      this.#hub.publish({ type: 'message.end', sessionId: live.record.id, runId: live.runId ?? '', text: '', settings, usage, ...(durationMs !== undefined ? { durationMs } : {}) });
      return;
    }
    const standing = final && quietFinal && live.standingReplyId && live.lastReply?.id === live.standingReplyId ? live.lastReply : undefined;
    const finishAck = final && live.nextStepsRetried && quietFinal;
    const hold = this.#hasOutputHooks(live) || (this.#requiresNextSteps(live) && (!live.nextStepsChecked || live.nextStepsRetried));
    if (standing) {
      // The check kept the answer written before it: the NO_REPLY that follows adds no row and the answer stays last.
      live.lastText = standing.text;
      live.finalReplyId = standing.id;
      this.#hub.publish({ type: 'message.end', sessionId: live.record.id, runId: live.runId ?? '', text: '', settings, usage, ...(durationMs !== undefined ? { durationMs } : {}) });
      return;
    }
    if (finishAck || (final && text.trim() && hold)) {
      if (finishAck) live.lastText = live.pendingReply?.text ?? '';
      else {
        live.pendingReply = item;
        live.finalReplyId = item.id;
      }
      // Clear the provisional stream while the session remains running; only the accepted answer becomes a row.
      this.#hub.publish({ type: 'message.end', sessionId: live.record.id, runId: live.runId ?? '', text: '', settings, usage, ...(durationMs !== undefined ? { durationMs } : {}) });
      return;
    }
    this.#publishReply(live, item, final);
  }

  #publishReply(live: LiveSession, item: Extract<TimelineItem, { kind: 'assistant' }>, final = false): void {
    if (live.statusReports?.size && item.text.includes('howl-status')) {
      item.statusSnapshots = [...live.statusReports.values()].filter((report) =>
        item.text.includes(report.change) || report.change === live.record.openspec?.change);
    }
    if (item.text.trim() && !isQuietReply(item.text)) live.answerPublished = true;
    const repeated = live.lastReply && item.text.trim() && repeatsReply(live.lastReply.text, item.text) ? live.lastReply : undefined;
    const existing = repeated ? this.#timeline.list(live.record.id).find((entry) => entry.id === repeated.id) : undefined;
    if (repeated && existing?.kind === 'assistant') {
      // The model wrote the same answer again after a bookkeeping tool: keep one row, with the latest wording (it
      // may have fixed a typo), and clear the provisional stream. `timeline.item` updates the row in place.
      if (existing.text !== item.text) {
        const merged: TimelineItem = {
          ...existing,
          text: item.text,
          ...(item.statusSnapshots && { statusSnapshots: item.statusSnapshots }),
          ...(item.original !== undefined ? { original: item.original, rewrittenBy: item.rewrittenBy } : {}),
        };
        this.#timeline.replace(live.record.id, merged);
        this.#hub.publish({ type: 'timeline.item', sessionId: live.record.id, item: merged });
        live.lastReply = { id: repeated.id, text: item.text };
      }
      if (final) live.finalReplyId = repeated.id;
      this.#hub.publish({ type: 'message.end', sessionId: live.record.id, runId: live.runId ?? '', text: '', settings: item.settings, usage: item.usage, ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}) });
      return;
    }
    if (item.text.trim()) {
      this.#timeline.append(live.record.id, item);
      live.lastReply = { id: item.id, text: item.text };
      if (final) live.finalReplyId = item.id;
    }
    this.#hub.publish({ type: 'message.end', sessionId: live.record.id, runId: live.runId ?? '', text: item.text, itemId: item.id, ...(item.statusSnapshots && { statusSnapshots: item.statusSnapshots }), settings: item.settings, usage: item.usage, ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}) });
    if (item.original !== undefined) this.#hub.publish({ type: 'timeline.item', sessionId: live.record.id, item });
  }

  // ---------- events ----------

  #onEvent(live: LiveSession, event: AgentSessionEvent): void {
    const record = live.record;
    const sessionId = record.id;
    switch (event.type) {
      case 'message_start': {
        if (live.meta.queue.length && !live.starting) void this.#deliverSteers(live);
        if (live.meta.inbox.length && !live.starting) void this.#deliverInbox(record);
        return;
      }
      case 'message_update': {
        live.turn?.activity();
        if (live.silentPlanTurn || live.nextStepsRetried || live.turnWork?.planReplyPending) return;
        const update = event.assistantMessageEvent as unknown as { type: string; delta?: string };
        if (update.type === 'text_delta' && typeof update.delta === 'string') {
          this.#hub.publish({ type: 'text.delta', sessionId, runId: live.runId ?? '', text: update.delta });
        } else if (update.type === 'thinking_delta' && typeof update.delta === 'string') {
          this.#hub.publish({ type: 'thinking.delta', sessionId, runId: live.runId ?? '', text: update.delta });
        }
        return;
      }
      case 'message_end': {
        if (event.message.role === 'custom' && event.message.customType === SESSION_INBOX_MESSAGE) {
          const item = live.meta.inbox[0];
          if (item && item.id === event.message.details) {
            // PI persists the custom message directly after notifying its listeners.
            queueMicrotask(() => {
              this.#acceptInbox(live, item);
              live.inboxSteerId = undefined;
              void this.#deliverInbox(record);
            });
          }
          return;
        }
        const message = event.message as unknown as { role?: string; customType?: string; content?: unknown; usage?: PiUsage; stopReason?: unknown; errorMessage?: unknown; durationMs?: unknown };
        const steerId = message.role === 'user' ? midTaskId(textOfContent(message.content)) : null;
        if (steerId && live.steered.has(steerId)) {
          // As with the inbox: PI persists the message directly after notifying its listeners.
          queueMicrotask(() => this.#acceptSteer(live, steerId));
          return;
        }
        if (message.role === 'custom' && message.customType === 'plan-reminder' && live.turnWork) {
          live.turnWork.planReplyPending = true;
        }
        if (message.role === 'assistant') {
          live.turn?.modelCall();
          // Reasoning is how the agent got there, not what it says: it becomes its own quiet item (the chat folds it
          // into the "Worked" group) instead of leading the reply at body size.
          const thinking = thinkingOfContent(message.content);
          let text = textOfContent(message.content);
          if (live.carriedReply && text.trim() && message.stopReason !== 'toolUse' && !providerFailure(message)) {
            text = isQuietReply(text) ? live.carriedReply : `${live.carriedReply}\n\n${text}`;
            live.carriedReply = undefined;
          }
          const quiet = live.turnWork?.planReplyPending && text.trim() === QUIET_REPLY;
          if (quiet) live.quietFinal = true;
          if (live.turnWork) live.turnWork.planReplyPending = false;
          if (thinking && !quiet) this.#appendThinking(live, thinking);
          // A message that only reasoned is not a result: the session card keeps the last answer.
          if (text.trim() && !quiet && !live.silentPlanTurn) live.lastText = text;
          // A failed request ends the turn with no content; remember why, and report it when the run settles
          // (a later good message, after PI's own retry, clears it).
          const failure = providerFailure(message);
          const failedProvider = backendOfModel(record.model) === 'deepseek' ? 'deepseek' : 'openrouter';
          live.providerError = failure
            ? friendlyProviderError(failure, failedProvider === 'deepseek' ? deepSeekKey() : openRouterKey(), failedProvider)
            : null;
          const usage = requestUsage(message.usage);
          const settings = this.#requestSnapshot(live, record);
          // PI measures the request from send to end with a monotonic clock; older messages and some backends have none.
          const durationMs = typeof message.durationMs === 'number' && Number.isFinite(message.durationMs) && message.durationMs >= 0
            ? Math.round(message.durationMs)
            : undefined;
          if (!quiet) this.#completeMessage(live, text, settings, usage, message.stopReason !== 'toolUse' && !failure, durationMs);
          this.#usage(live, message.usage, durationMs);
        }
        return;
      }
      case 'tool_execution_start': {
        this.#toolStarted(live, event.toolName);
        // A read of a skill file is the moment a skill is actually used: PI lists
        // skills in the prompt and leaves it to the agent to open the one it needs.
        const read = skillRead(record.cwd, event.toolName, event.args);
        if (read && this.#logSkills(record, [read.name], 'read', read.path)) {
          this.#save();
          this.#publishSummary(record);
        }
        const item: TimelineItem = {
          kind: 'tool',
          id: `t_${event.toolCallId}`,
          at: nowIso(),
          callId: event.toolCallId,
          name: event.toolName,
          title: toolTitle(event.toolName, event.args),
          args: event.args,
        };
        this.#timeline.append(sessionId, item);
        this.#hub.publish({
          type: 'tool.start',
          sessionId,
          runId: live.runId ?? '',
          callId: event.toolCallId,
          name: event.toolName,
          title: item.kind === 'tool' ? item.title : event.toolName,
          args: event.args,
        });
        return;
      }
      case 'tool_execution_update': {
        const partial = textOfContent((event.partialResult as { content?: unknown } | undefined)?.content);
        if (partial) this.#hub.publish({ type: 'tool.update', sessionId, runId: live.runId ?? '', callId: event.toolCallId, text: partial });
        return;
      }
      case 'tool_execution_end': {
        if (live.meta.queue.length) void this.#deliverSteers(live);
        if (live.meta.inbox.length) void this.#deliverInbox(record);
        live.turn?.toolEnd(!event.isError);
        const result = event.result as { content?: unknown } | undefined;
        const text = textOfContent(result?.content);
        // A thrown error can arrive outside `content` (an `error`/`message` on the result or on the event).
        const resultText = event.isError ? failedResultText(text, result, (event as { error?: unknown }).error) : text;
        const images = this.#captureImages(result?.content);
        this.#updateItem(sessionId, `t_${event.toolCallId}`, (item) => {
          if (item.kind !== 'tool') return item;
          return { ...item, ok: !event.isError, resultText, durationMs: event.durationMs, ...(images.length ? { images } : {}) };
        });
        this.#hub.publish({
          type: 'tool.end',
          sessionId,
          runId: live.runId ?? '',
          callId: event.toolCallId,
          ok: !event.isError,
          resultText,
          durationMs: event.durationMs,
          ...(images.length ? { images } : {}),
        });
        return;
      }
      case 'compaction_start': {
        this.#hub.publish({ type: 'compaction', sessionId, phase: 'start', reason: event.reason });
        return;
      }
      case 'compaction_end': {
        // One that failed or was stopped changed nothing, so the thread must not say it happened.
        if (!event.result) return;
        // The summary is a model call of its own: its cost counts, but its prompt is not the session's context.
        this.#usage(live, event.result.usage);
        // PI's estimate, until the next reply reports the real size.
        if (event.result.estimatedTokensAfter !== undefined) this.#setContext(record, event.result.estimatedTokensAfter, null);
        this.#compacted(record, event.reason);
        return;
      }
      case 'agent_settled': {
        // A turn the provider failed is an error, not a clean finish: it shows in the chat with Retry,
        // and the queue is left for the user (the next message would hit the same failure).
        if (live.providerError && !event.aborted) {
          const reason = live.providerError;
          live.providerError = null;
          if (this.#retryTransient(live, reason)) return;
          this.#failRun(live, new Error(reason));
          return;
        }
        this.#settle(live, event.aborted);
        return;
      }
      case 'session_info_changed': {
        if (event.name && !record.openspec?.stage && !leadRole(record)) {
          record.title = event.name;
          record.updatedAt = nowIso();
          this.#save();
          this.#publishSummary(record);
        }
        return;
      }
      case 'queue_update': {
        // The user's own mid-task messages are drawn as queue rows until they are read.
        live.steering = event.steering.filter((text) => !midTaskId(text));
        this.#publishQueue(live);
        return;
      }
      case 'auto_retry_start': {
        live.turn?.retry(`PI retry ${event.attempt}/${event.maxAttempts}: ${event.errorMessage ?? 'provider error'}`);
        if (!live.record.hookRun) this.#hub.publish({ type: 'notice', sessionId, level: 'warn', text: `Retrying after an error (attempt ${event.attempt}/${event.maxAttempts})` });
        return;
      }
      case 'auto_retry_end': {
        if (!event.success && event.finalError && !live.record.hookRun) {
          this.#hub.publish({ type: 'notice', sessionId, level: 'error', text: event.finalError });
        }
        return;
      }
      case 'turn_end': {
        return;
      }
      default:
        return;
    }
  }

  // ---------- Copilot backend events ----------

  #onCopilotEvent(live: LiveSession, event: CopilotEvent): void {
    const record = live.record;
    const sessionId = record.id;
    if (live.compactReply !== undefined && (event.type === 'text' || event.type === 'thinking' || event.type === 'assistant.end')) {
      if (event.type === 'text') live.compactReply += event.text;
      return;
    }
    switch (event.type) {
      case 'context.config': {
        if (record.contextTier !== event.contextTier) {
          // A tier is not a token count; wait for the CLI's next usage update.
          record.contextWindow = null;
          this.#hub.publish({ type: 'context', sessionId, used: record.contextTokens ?? 0, size: null });
        }
        record.contextTier = event.contextTier;
        record.contextOptions = event.contextOptions;
        this.#save();
        this.#publishSummary(record);
        return;
      }
      case 'config.resolved': {
        // With `auto` (or after any change made inside the CLI) the model and effort in use are not the ones
        // we last stored. Keep the record on what the CLI reports so every picker shows the values in use.
        const model = event.model ? `copilot/${event.model}` : null;
        const thinking = model === 'copilot/fusion'
          ? (live.running ? null : fusionTier(event.effort))
          : thinkingFromEffort(event.effort);
        let changed = false;
        if (model && record.model !== model) { record.model = model; changed = true; }
        if (thinking && THINKING.has(thinking) && record.thinking !== thinking) { record.thinking = thinking; changed = true; }
        if (changed) {
          this.#save();
          this.#publishSummary(record);
        }
        return;
      }
      case 'text': {
        live.turn?.activity();
        if (live.silentPlanTurn || live.nextStepsRetried) return;
        this.#hub.publish({ type: 'text.delta', sessionId, runId: live.runId ?? '', text: event.text });
        return;
      }
      case 'thinking': {
        if (live.silentPlanTurn) return;
        // Copilot reports reasoning as chunks, so the message that holds it only exists on our side.
        live.thinkingText += event.text;
        this.#hub.publish({ type: 'thinking.delta', sessionId, runId: live.runId ?? '', text: event.text });
        return;
      }
      case 'assistant.end': {
        live.turn?.modelCall();
        this.#appendThinking(live, live.thinkingText);
        live.thinkingText = '';
        if (!live.silentPlanTurn) live.lastText = event.text;
        const usage = this.#copilotCallUsage(live);
        const settings = this.#requestSnapshot(live, record);
        this.#completeMessage(live, event.text, settings, usage, event.final, event.durationMs);
        return;
      }
      case 'tool.start': {
        const toolName = canonicalMcpName(event.name, event.title, [
          MCP_SERVER_NAME,
          ...copilotMcpServers(record.cwd, record.mcp ?? [], record.scopeId).map((server) => String(server.name)),
        ]) ?? event.name;
        this.#toolStarted(live, toolName);
        // The CLI's own `skill` tool, or a view of a SKILL.md, is the moment it uses a skill (a persistent one then survives compaction).
        const read = skillRead(record.cwd, toolName, event.args);
        if (read && this.#logSkills(record, [read.name], 'read', read.path)) {
          this.#save();
          this.#publishSummary(record);
        }
        (live.copilotTools ??= new Map()).set(event.callId, {
          name: toolName,
          args: (event.args ?? {}) as Record<string, unknown>,
          own: !!(ownMcpToolName(event.title) ?? ownMcpToolName(event.name)),
        });
        const item: TimelineItem = {
          kind: 'tool',
          id: `t_${event.callId}`,
          at: nowIso(),
          callId: event.callId,
          name: toolName,
          title: event.title,
          args: event.args,
        };
        this.#timeline.append(sessionId, item);
        this.#hub.publish({
          type: 'tool.start',
          sessionId,
          runId: live.runId ?? '',
          callId: event.callId,
          name: toolName,
          title: event.title,
          args: event.args,
        });
        return;
      }
      case 'tool.update': {
        this.#hub.publish({ type: 'tool.update', sessionId, runId: live.runId ?? '', callId: event.callId, text: event.text });
        return;
      }
      case 'tool.end': {
        live.turn?.toolEnd(event.ok);
        // The CLI's own results cannot be wrapped, but they still taint: shell, file, web and third-party MCP output.
        // The engine's own MCP tools are wrapped (and marked) where they answer, in copilotMcpTools.
        const started = live.copilotTools?.get(event.callId);
        if (started && !started.own && resultIsUntrusted(started.name === 'tool' ? 'mcp__cli' : started.name === 'webfetch' ? 'web_fetch' : started.name)) {
          this.#markUntrusted(live, sourceOf(started.name === 'webfetch' ? 'web_fetch' : started.name, started.args));
        }
        const images = this.#storeImages(event.images ?? []);
        // The CLI's own todo table (its `sql` tool) is mirrored into the header, unless the agent writes the plan itself.
        if (started?.name === 'sql' && event.ok) this.#mirrorSqlTodos(live, started.args.query);
        // A failed call always says why; an engine-side refusal with no text still reads as one.
        const resultText = event.ok ? event.resultText : failedResultText(event.resultText);
        this.#updateItem(sessionId, `t_${event.callId}`, (item) => (
          item.kind === 'tool'
            ? { ...item, ok: event.ok, resultText, durationMs: event.durationMs, ...(images.length ? { images } : {}) }
            : item
        ));
        this.#hub.publish({
          type: 'tool.end',
          sessionId,
          runId: live.runId ?? '',
          callId: event.callId,
          ok: event.ok,
          resultText,
          durationMs: event.durationMs,
          ...(images.length ? { images } : {}),
        });
        // Copilot results cannot be changed, but the hooks still see them and can leave the agent a note.
        const startsCommand = !!started && ownMcpToolName(started.name) === 'start_command';
        if (started && (!started.own || startsCommand) && this.#hooks) {
          void this.#hooksAfterTool(live, startsCommand ? 'bash' : started.name, started.args, event.resultText ?? '', event.ok, record.branch ?? null);
        }
        return;
      }
      case 'usage': {
        this.#copilotUsage(live, event.usage);
        return;
      }
      case 'plan': {
        // The CLI keeps its own plan; show it in the same panel as a PI session's todo_write.
        this.writeTodos(record.id, event.todos);
        return;
      }
      case 'compaction': {
        record.copilotGreeted = false;
        record.skillsReinject = true;
        live.lastContext = undefined;
        live.lastApprovals = undefined;
        live.lastWorkspace = undefined;
        return;
      }
      case 'context': {
        this.#setContext(record, event.used, event.size);
        return;
      }
      case 'notice': {
        if (!live.record.hookRun) this.#hub.publish({ type: 'notice', sessionId, level: event.level, text: event.text });
        return;
      }
      default:
        return;
    }
  }

  /** Record what the model holds in its window right now and tell the open chat. */
  #setContext(record: SessionRecord, used: number, size: number | null): void {
    record.contextTokens = used;
    const live = this.#live.get(record.id);
    if (used > 0 && live?.rolloverItemId) {
      const id = live.rolloverItemId;
      live.rolloverItemId = undefined;
      this.#updateItem(record.id, id, (item) => (item.kind === 'compaction' ? { ...item, tokensAfter: used } : item));
      const item = this.#timeline.list(record.id).find((entry) => entry.id === id);
      if (item) this.#hub.publish({ type: 'timeline.item', sessionId: record.id, item });
    }
    if (size) record.contextWindow = size;
    record.updatedAt = nowIso();
    this.#save();
    // A caller that only knows the used tokens (a PI usage record) must not take the window away: the chat turns
    // the window it has into the "Context N%" bar, so publishing null there drops the bar for the rest of the turn.
    const window = size || record.contextWindow || 0;
    this.#hub.publish({ type: 'context', sessionId: record.id, used, size: window || null });
    this.#publishSummary(record);
    if (this.#hooks && window > 0 && used > 0) {
      const percent = Math.round((used / window) * 100);
      // Below a threshold again (a compaction): it may fire again on the next crossing.
      this.#hooks.resetContext(record.id, percent);
      this.#fireHooksLater(record, { trigger: 'context-threshold', context: { percent, used, size: window } });
    }
    this.#budgetHooks(record);
  }

  /** The `budget` hooks: cost so far, and how long the running turn has taken. Each fires once per threshold. */
  #budgetHooks(record: SessionRecord): void {
    if (!this.#hooks?.any('budget', record.scopeId)) return;
    const turnStart = this.#turnStartedAt.get(record.id);
    const turnMinutes = turnStart ? (Date.now() - turnStart) / 60_000 : 0;
    this.#fireHooksLater(record, { trigger: 'budget', turnMinutes, text: `${record.costUsd}` });
  }

  /** When each running turn started, for the budget hooks' minutes. */
  #turnStartedAt = new Map<string, number>();

  /**
   * The AI credits one Copilot model call cost: the CLI writes a usage record per call to its own log, so a call's
   * share is the difference against what was already attributed. Its tokens arrive once per turn (ACP reports one
   * usage figure when the whole prompt resolves), so a message reports credits and no token counts.
   */
  #copilotCallUsage(live: LiveSession): RequestUsage | undefined {
    const record = live.record;
    this.#costs.copilot(record);
    const calls = readSessionCalls(record.copilotSessionId);
    let served: RequestUsage['served'] | null = null;
    if (calls) {
      // A turn started before the log existed has seen none of it.
      served = servedBy(calls.slice(Math.min(live.callsSeen ?? 0, calls.length)));
      live.callsSeen = calls.length;
    }
    const credits = readSessionCredits(record.copilotSessionId);
    if (credits == null) return served ? { served } : undefined;
    const seen = live.creditsSeen ?? Math.max(0, (record.credits ?? 0) - (record.copilotCreditsBefore ?? 0));
    live.creditsSeen = credits;
    const delta = Math.round((credits - seen) * 1000) / 1000;
    this.#refreshCredits(record);
    const usage: RequestUsage = { ...(delta > 0 ? { credits: delta } : {}), ...(served ? { served } : {}) };
    return Object.keys(usage).length ? usage : undefined;
  }

  /**
   * Copilot token usage is reported as prompt/response token counts; there is no
   * USD price over ACP, so the ledger stays in tokens. The AI credits the CLI has
   * actually spent come from its own event log (`readSessionCredits`), which is the
   * only authoritative figure: it counts subagents and compaction too.
   *
   * The prompt result sums every model call of the turn, so its `input` is not the
   * context size; that comes only from the ACP `usage_update` (`#setContext`).
   */
  #copilotUsage(live: LiveSession, usage: CopilotUsage): void {
    const record = live.record;
    const cacheRead = usage.cacheRead;
    const uncachedInput = Math.max(0, usage.input - cacheRead);
    record.inputTokens = (record.inputTokens ?? 0) + uncachedInput;
    record.outputTokens = (record.outputTokens ?? 0) + usage.output;
    record.cacheReadTokens = (record.cacheReadTokens ?? 0) + cacheRead;
    record.cacheWriteTokens = (record.cacheWriteTokens ?? 0) + usage.cacheWrite;
    record.tokens += uncachedInput + cacheRead + usage.output;
    this.#refreshCredits(record);
    record.updatedAt = nowIso();
    this.#save();
    this.#budgetHooks(record);
    this.#hub.publish({
      type: 'usage',
      sessionId: record.id,
      runId: live.runId ?? '',
      input: uncachedInput,
      output: usage.output,
      cacheRead,
      cacheWrite: usage.cacheWrite,
      ...(record.credits == null ? {} : { credits: record.credits }),
      costUsd: 0,
    });
  }

  /** The shared CLI process died (or was restarted on purpose): keep the session, reopen it on the next message. */
  #copilotExited(live: LiveSession, error?: Error): void {
    if (this.#live.get(live.record.id) === live) this.#live.delete(live.record.id);
    const planned = error instanceof CopilotRestartError;
    this.#hub.publish({
      type: 'notice',
      sessionId: live.record.id,
      level: planned ? 'info' : 'error',
      text: planned
        ? 'Copilot restarted to load the MCP servers you switched on. The next message resumes the conversation.'
        : 'The Copilot CLI stopped unexpectedly. The next message starts it again and resumes the conversation.',
    });
    this.#publishSummary(live.record);
  }

  /**
   * The approval policy a session runs under: the global settings, with the
   * session's own mode when it has one (`approvals`). Deny patterns and always
   * allowed tools stay global, and so does the read-only scope a review session
   * gets — that is a hard boundary, not a mode.
   */
  #policyFor(record: SessionRecord): ApprovalPolicy {
    return policyFor(this.#settings.get().approvalPolicy, record.approvals);
  }

  /** The policy's answer for one call of a session; ticking its own change's tasks never asks outside "Always ask". */
  #classify(record: SessionRecord, toolName: string, input: Record<string, unknown>, sessionAllowed: Set<string>): PermissionDecision {
    const policy = this.#policyFor(record);
    const decision = classify(toolName, input, policy, sessionAllowed, this.#canJudge(record));
    if (decision !== 'ask' || policy.mode === 'ask') return decision;
    const { cwd, writableDirs } = this.#taintContext(record);
    return editsOwnTaskList(toolName, input, record.openspec?.change, (file) => insideWritable(file, cwd, writableDirs)) ? 'allow' : 'ask';
  }

  /** Where a tainted session may write without asking: its folder, its worktree and the folders it was given. */
  #taintContext(record: SessionRecord): { cwd: string; writableDirs: string[] } {
    return { cwd: record.cwd, writableDirs: [...(record.worktree ? [record.worktree] : []), ...this.#writableDirs.flatMap((of) => of(record))] };
  }

  /** Records that untrusted content entered a session, keeps it on the record and tells the header. */
  #markUntrusted(live: LiveSession, source: string): void {
    markTainted(live.taint, source);
    if ((live.record.taintedBy?.length ?? 0) === live.taint.sources.length) return;
    live.record.taintedBy = [...live.taint.sources];
    this.#save();
    this.#publishSummary(live.record);
  }

  /** ACP asks before every gated tool call: our policy decides, the card asks the user. */
  /**
   * A Copilot CLI MCP server this workspace switched off (Workspace settings). The CLI's own switch is
   * app-wide and one CLI process serves every workspace, so the server still runs; its tools are refused here instead.
   */
  async #scopeMcpDenial(record: SessionRecord, tool: string): Promise<string | null> {
    if (record.backend !== 'copilot' || !tool) return null;
    const off = scopeCopilotOff('mcp', record.scopeId);
    if (!off.length) return null;
    const listed = await listCopilotCli(this.#copilot, record.cwd).catch(() => null);
    const server = mcpServerOfTool(tool, listed?.mcp.length ? listed.mcp.map((row) => row.name) : off);
    if (!server || !off.some((name) => name.toLowerCase() === server.toLowerCase())) return null;
    return `The ${server} MCP server is switched off in this workspace (Workspace settings): its tools are refused here. `
      + `Do not retry it; tell the user if the task needs it, and link them to the switch: [${server} in this workspace](${settingsHref('workspace', 'mcp', server)}).`;
  }

  /** What this session can use and whether each is on; on the Copilot backend it reads the CLI's own list, plugin blocks included. */
  async #capabilitySnapshot(record: SessionRecord): Promise<CapabilitySnapshot> {
    const listed = record.backend === 'copilot' ? await listCopilotCli(this.#copilot, record.cwd).catch(() => null) : null;
    return capabilitySnapshot(record.cwd, this.#settings.get().cliTools, record.scopeId, undefined, listed);
  }

  async #copilotApproval(
    live: LiveSession | null,
    request: CopilotPermissionRequest,
  ): Promise<'allow_once' | 'allow_always' | 'deny'> {
    if (!live) return 'deny';
    // The gateway (ADR-0061) judges each call it passes on as the server's own tool, when the call arrives.
    if (GATEWAY_TOOLS.has(copilotOwnTool(request.toolCall) ?? '')) return 'allow_once';
    if (copilotOwnTool(request.toolCall) !== 'start_command') return this.#copilotToolApproval(live, request, copilotOwnTool(request.toolCall));
    // Starting a background command is the shell by another name: it is judged, hooked and shown as `bash`.
    const command = String(toolArgs(request.toolCall).command ?? '').trim();
    // Asked without the command there is nothing to judge yet: #gateCopilotStart decides when the call arrives with it.
    if (!command) return 'allow_once';
    const answer = await this.#copilotToolApproval(live, { ...request, toolCall: { ...request.toolCall, kind: 'execute' } }, null);
    if (answer === 'deny') return 'deny';
    (live.approvedStarts ??= []).push(command);
    // Never "always" to the CLI: it would stop asking for every later command.
    return 'allow_once';
  }

  /**
   * The CLI ends the turn on any refusal and does not tell the agent why, so every refusal howlness makes by itself queues
   * a note for the agent's next turn. The user's own "deny" on a card queues none: they decided to stop it.
   */
  #queueRefusalNote(live: LiveSession, toolName: string, args: Record<string, unknown>, reason: string): void {
    (live.hookFollowUp ??= []).push({
      text: `Your call ${oneLine(describeTool(toolName, args), 160)} was refused: ${reason.replace(/\.\s*$/, '')}. Do not retry it as it was; take another way, or ask the user to run it or to approve it.`,
      hook: false,
    });
  }

  /**
   * A refusal's warning. The Copilot CLI ends a turn on a refusal and `#failRun` then tells the user once, with the
   * session to open, so a warning is held until the turn shows it went on without ending (a PI turn has no such end).
   */
  #noticeRefusal(live: LiveSession, text: string): void {
    if (live.copilot) (live.refusalNotices ??= []).push(text);
    else if (!live.record.hookRun) this.#hub.publish({ type: 'notice', sessionId: live.record.id, level: 'warn', text });
  }

  /** `show`: the turn went on or failed otherwise, so its refusals are news; a refused turn is told once by its error. */
  #flushRefusalNotices(live: LiveSession, show: boolean): void {
    const held = live.refusalNotices ?? [];
    live.refusalNotices = [];
    if (!show || live.record.hookRun) return;
    for (const text of new Set(held)) this.#hub.publish({ type: 'notice', sessionId: live.record.id, level: 'warn', text });
  }

  /**
   * Refuses a call on the Copilot backend and gets the reason to the agent: in the tool's own error where howlness runs
   * the call (`told`), else as the next turn, since the CLI ends the turn on a refusal and has no field for a reason.
   */
  #refuseCopilotCall(live: LiveSession, toolName: string, args: Record<string, unknown>, shown: string, reason: string, told?: ToldRefusal): 'deny' {
    if (told) {
      told.reason = reason;
      return 'deny';
    }
    live.turnDenials?.push(`\`${oneLine(describeTool(toolName, args), 160)}\`: ${shown}`);
    this.#queueRefusalNote(live, toolName, args, reason);
    return 'deny';
  }

  /** `ownTool`: the engine's own MCP tool this call is, judged under its own name. `told`: the caller answers the agent itself. */
  async #copilotToolApproval(
    live: LiveSession,
    request: CopilotPermissionRequest,
    ownTool: string | null,
    told?: ToldRefusal,
  ): Promise<'allow_once' | 'allow_always' | 'deny'> {
    const policy = this.#policyFor(live.record);
    // The engine's own MCP tools: the CLI guesses a kind from the name (rename_session → move, todo_write → edit,
    // set_goal → a generic tool) and the gates below would take them for file edits or writes. Judge them by their own
    // name, as PI sessions do.
    const toolName = ownTool ?? mapToolName(request.toolCall.kind);
    const args = toolArgs(request.toolCall);
    const denial = notesWriteDenial(toolName, args, paths.notes())
      // A lead coordinates: it never runs a test, check, build or dev server itself, in any approval mode (ADR-0084).
      ?? (leadRole(live.record) ? masterShellDenial(toolName, args) : null)
      ?? (ownTool ? null : await this.#scopeMcpDenial(live.record, request.toolCall.name ?? ''))
      // PI enforces a preset's tool list by not declaring the tools; the CLI has its own, so refuse them here.
      // The persona in force: one picked while this turn runs binds the next one.
      ?? presetToolDenial(live.record.sideOf ? sideChatPreset(this.preset(live.presetId, live.record.cwd, live.record.scopeId)) : this.preset(live.presetId, live.record.cwd, live.record.scopeId), toolName)
      ?? cliToolDenial(toolName, args, this.#settings.get().cliTools, live.record.scopeId)
      // The CLI's `session/new` servers carry no tool filter: a disabled MCP tool is refused here.
      ?? disabledMcpToolDenial(
        request.toolCall.name ?? '',
        toolName === 'tool' ? request.toolCall.title ?? '' : '',
        sessionDisabledMcpTools(live.record.cwd, live.record.mcp ?? [], live.record.scopeId),
      );
    this.#logUsage(live.record, request.toolCall.name?.startsWith('mcp__') ? request.toolCall.name : toolName, args, !!denial);
    if (denial) {
      const text = denial;
      this.#noticeRefusal(live, denialForUser(text));
      return this.#refuseCopilotCall(live, toolName, args, denialForUser(text), text, told);
    }
    const hooked = ownTool ? {} : await this.#hooksBeforeTool(live, toolName, args);
    if (hooked.deny || hooked.args) {
      // ACP can only allow or reject: a hook that changes the call refuses it and hands the corrected call over once
      // the CLI has ended the turn (it ends a turn after a refusal), so the agent makes it again (AGENTIC-HOOKS.md §1.1).
      const reason = hooked.denyReason ?? `an agentic hook wants this call made with these arguments instead: ${JSON.stringify(hooked.args)}`;
      if (told) {
        told.reason = hooked.deny ?? reason;
        this.#noticeRefusal(live, `Agentic hook: ${reason}`);
        return 'deny';
      }
      live.turnDenials?.push(`\`${oneLine(describeTool(toolName, args), 160)}\`: ${reason}`);
      (live.hookFollowUp ??= []).push({
        text: `Your call ${oneLine(describeTool(toolName, args), 160)} was refused: ${hooked.deny ?? reason}. ${hooked.deny ? 'Do not repeat it as it was.' : 'Make the call again with those arguments.'}`,
        hook: true,
      });
      this.#noticeRefusal(live, `Agentic hook: ${reason}`);
      return 'deny';
    }
    // The engine's own MCP tools are the ones PI sessions run without asking (see INTERNAL_TOOLS), under the same limits.
    // Injection containment (taint.ts): once untrusted content is in the session these ask even where the mode allows,
    // as in PI sessions — but never in "allow all", the user's standing answer to every card.
    const taintTool = ownTool ?? (toolName === 'webfetch' ? 'web_fetch' : toolName);
    const taint = taintAsks(policy.mode) ? taintReason(taintTool, args, live.taint, this.#taintContext(live.record)) : null;
    if (ownTool && !taint && (COPILOT_MCP_TOOLS.has(ownTool) || ownTool === 'publish_artifact' || ownTool === 'read_artifacts')) return 'allow_once';
    const classified = this.#classify(live.record, toolName, args, live.sessionAllowed);
    // A denied call stays denied: untrusted content or a hook can only make an allowed one ask.
    const decision = classified === 'deny' ? 'deny' : taint || hooked.ask ? 'ask' : classified;
    if (decision === 'allow' || (decision === 'ask' && hooked.allow && !hooked.ask && !taint && !heldForJudgement(toolName, args, policy))) {
      noteHosts(live.taint, taintTool, args);
      return 'allow_once';
    }
    if (decision === 'deny') {
      const reason = denialReason(toolName, args, policy);
      this.#noticeRefusal(live, `The approval policy blocked this tool (${toolName}): ${reason}.`);
      return this.#refuseCopilotCall(live, toolName, args, `${reason}. ${policyFix(reason)}`, reason, told);
    }
    const title = permissionPreview(request.toolCall) || request.toolCall.title || toolName;
    // A card a hook asked for stays a card (ADR-0057).
    const auto = policy.mode === 'auto' && !hooked.ask
      ? await this.#autoApprove(live.record, { toolName, input: args, title, taint }).catch(() => ({ verdict: 'ask' as const, reason: undefined }))
      : null;
    if (auto?.verdict === 'allow') {
      noteHosts(live.taint, taintTool, args);
      return 'allow_once';
    }
    if (auto?.verdict === 'block') {
      const reason = `auto approval blocked it: ${auto.reason ?? 'it looked risky'}`;
      return this.#refuseCopilotCall(live, toolName, args, reason, reason, told);
    }
    const reason = [taint, auto?.reason].filter(Boolean).join(' ');
    const answer = await this.#requestApproval(live, {
      toolName,
      input: args,
      title,
      runId: live.runId ?? '',
      callId: request.toolCall.toolCallId ?? 'copilot-call',
      ...(reason ? { reason } : {}),
    });
    if (typeof answer === 'object') return this.#refuseCopilotCall(live, toolName, args, answer.refused, answer.refused, told);
    if (answer === 'deny' && told) told.reason = USER_DENIED;
    if (answer !== 'deny') noteHosts(live.taint, taintTool, args);
    // In auto, "always" for a shell tool cannot reach the CLI: it would stop asking, and auto keeps judging each command.
    if (answer === 'allow_always' && policy.mode === 'auto' && SHELL.has(toolName)) return 'allow_once';
    if (answer === 'allow_session' && taint) return 'allow_once';
    if (answer === 'allow_always' && taint) return 'allow_once';
    if (answer === 'allow_session') {
      live.sessionAllowed.add(toolName);
      return 'allow_once';
    }
    return answer === 'allow_always' ? 'allow_always' : answer === 'allow_once' ? 'allow_once' : 'deny';
  }

  /**
   * ACP elicitation is how newer Copilot CLIs surface `ask_user`. Each field of its form becomes
   * a question of the same card PI sessions use (several are answered one by one), so the user
   * sees every field's title and description and each answer goes back into its own field;
   * a typed answer outside the choices is sent as typed, since Copilot treats choices as suggestions.
   */
  async #copilotQuestion(
    live: LiveSession | null,
    request: CopilotElicitationRequest,
  ): Promise<{ action: 'accept'; content: Record<string, unknown> } | { action: 'decline' } | { action: 'cancel' }> {
    if (!live || !askCardsAllowed(live.record.mode)) return { action: 'decline' };
    const mapping = mapElicitation(request);
    if (!mapping) return { action: 'decline' };
    const questions = mapping.fields.length
      ? mapping.fields.map((field) => ({
        question: field.question,
        ...(field.context ? { context: field.context } : {}),
        choices: field.choices,
        allowFreeform: true,
        ...(field.multiple ? { multiple: true } : {}),
        recommended: field.recommended,
      }))
      : [{ question: mapping.question, choices: [], allowFreeform: true, recommended: null }];
    const reply = await this.askUser(live, { questions }, { rawAnswer: true });
    if (isDismissedAnswer(reply.text)) return { action: 'cancel' };
    const content = elicitationContent(mapping, reply.answers ?? [reply.text]);
    if (!content) {
      this.#hub.publish({
        type: 'notice',
        sessionId: live.record.id,
        level: 'warn',
        text: 'The answer did not fit the question the Copilot agent asked; it was told the user declined.',
      });
      return { action: 'decline' };
    }
    return { action: 'accept', content };
  }

  #capabilities(record: SessionRecord): BackendCapabilities {
    const questions = askCardsAllowed(record.mode);
    if (record.backend === 'copilot') {
      return {
        steering: false,
        questions: questions && (this.#copilot.cachedStatus()?.questions ?? false),
        // The CLI's own plan updates and set_goal/todo_write over the engine's MCP endpoint fill the panel.
        plan: true,
        artifacts: true,
        subagents: false,
        skills: true,
        approvals: true,
        modelSwitch: true,
        costUnit: 'credits',
      };
    }
    return {
      steering: true,
      questions,
      plan: true,
      artifacts: true,
      subagents: true,
      skills: true,
      approvals: true,
      modelSwitch: true,
      costUnit: 'usd',
    };
  }

  /** Images already kept, by the hash of their bytes. */
  #storedImages = new Map<string, ToolImage>();

  /** Screenshots (and any other image tool result) become attachments the chat can show. */
  #captureImages(content: unknown): ToolImage[] {
    return this.#storeImages(imageBlocks(content));
  }

  #storeImages(blocks: Array<{ data: string; mimeType: string }>): ToolImage[] {
    const images: ToolImage[] = [];
    for (const block of blocks) {
      const mime = block.mimeType;
      const ext = imageExtension(mime);
      try {
        const bytes = Buffer.from(block.data, 'base64');
        if (!bytes.length || bytes.length > 20 * 1024 * 1024) continue;
        // A screenshot is stored when it is taken (its result names the link) and seen again in the tool result.
        const digest = createHash('sha256').update(bytes).digest('hex');
        const kept = this.#storedImages.get(digest);
        if (kept) {
          images.push(kept);
          continue;
        }
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const ref = this.#attachments.add({ name: `screenshot-${stamp}${ext}`, mime, bytes });
        const stored = { id: ref.id, name: ref.name };
        this.#storedImages.set(digest, stored);
        images.push(stored);
      } catch {
        // an attachment that cannot be stored must not fail the tool call
      }
    }
    return images;
  }

  #usage(live: LiveSession, usage: PiUsage | undefined, ms?: number): void {
    if (!usage) return;
    const record = live.record;
    this.#costs.pi(record, usage, { ms, context: live.contextSize });
    const input = Number(usage.input ?? 0);
    const output = Number(usage.output ?? 0);
    const cacheRead = Number(usage.cacheRead ?? 0);
    const cacheWrite = Number(usage.cacheWrite ?? 0);
    const costUsd = Number(usage.cost?.total ?? 0);
    record.costUsd = Number((record.costUsd + costUsd).toFixed(6));
    record.tokens += input + output + cacheRead;
    record.inputTokens = (record.inputTokens ?? 0) + input;
    record.outputTokens = (record.outputTokens ?? 0) + output;
    record.cacheReadTokens = (record.cacheReadTokens ?? 0) + cacheRead;
    record.cacheWriteTokens = (record.cacheWriteTokens ?? 0) + cacheWrite;
    record.updatedAt = nowIso();
    this.#save();
    if (Number.isFinite(costUsd) && costUsd > 0) this.#recordDailySpend({ usd: costUsd }, record.backend ?? 'openrouter');
    this.#hub.publish({
      type: 'usage',
      sessionId: record.id,
      runId: live.runId ?? '',
      input,
      output,
      cacheRead,
      cacheWrite,
      costUsd,
    });
    // One PI usage record is one model call, so its prompt size is the context size. What was written to the cache is part
    // of the prompt too: without it a cold call would read as an almost empty context.
    const prompt = input + cacheRead + cacheWrite;
    live.lastCallAt = Date.now();
    record.contextBase ??= prompt || undefined;
    this.#setContext(record, prompt, null);
  }

  #updateItem(sessionId: string, itemId: string, update: (item: TimelineItem) => TimelineItem): void {
    const items = this.#timeline.list(sessionId);
    const item = items.find((entry) => entry.id === itemId);
    if (!item) return;
    this.#timeline.replace(sessionId, update(item));
  }

  // ---------- questions ----------

  async askUser(
    live: LiveSession,
    input: AskUserRequest,
    options: { rawAnswer?: boolean } = {},
  ): Promise<AskUserReply> {
    if (!askCardsAllowed(live.record.mode)) {
      return { text: 'This session is in autopilot mode and has no ask_user tool: ask the user in your reply instead.', images: [] };
    }
    // A launched session may ask the session that started it instead of the user
    // (ask_user with ask="parent"); when that session cannot answer, the user is asked.
    const parent = input.ask === 'parent' && options.rawAnswer !== true ? this.#askerOf(live.record) : null;
    const asked = input.questions.filter((item) => item.question.trim());
    if (!asked.length) throw fail('a question needs a question', 400);
    // A batch (several questions in one call) is answered one by one in a wizard; the tool call
    // settles once, when the user submits it, so every question of the call carries its identity.
    const batchId = asked.length > 1 ? shortId('qb') : null;
    const questions: Question[] = asked.map((item, index) => ({
      id: shortId('q'),
      sessionId: live.record.id,
      ref: `Q-${shortId('r').slice(2, 8)}`,
      question: item.question,
      context: item.context,
      choices: item.choices.map((label) => ({ label })),
      allowFreeform: item.allowFreeform,
      ...(item.multiple ? { multiple: true } : {}),
      ...(item.recommended !== undefined ? { recommended: item.recommended } : {}),
      createdAt: nowIso(),
      answeredAt: null,
      answer: null,
      askedOf: parent ? this.#senderOf(parent) : null,
      ...(batchId ? { batchId, batchIndex: index + 1, batchTotal: asked.length } : {}),
    }));
    // No timeout: the turn waits as long as it takes. The tool result is the answers,
    // so the only ways out are the submit (by the user or the session asked) or stopping the turn (abort).
    return new Promise<AskUserReply>((resolve) => {
      let settled = false;
      const settle = (reply: AskUserReply) => {
        if (settled) return;
        settled = true;
        for (const question of questions) live.questions.delete(question.id);
        resolve(reply);
      };
      for (const question of questions) {
        live.questions.set(question.id, { question, batch: questions, resolve: settle, raw: options.rawAnswer === true });
        live.meta.questions.push(question);
        this.#timeline.append(live.record.id, { kind: 'question', id: `q_${question.id}`, at: question.createdAt, question });
        this.#hub.publish({ type: 'question.asked', sessionId: live.record.id, question });
      }
      this.#saveMeta(live.record, live.meta);
      live.record.state = 'needs';
      live.record.updatedAt = nowIso();
      this.#save();
      this.#publishSummary(live.record);
      if (parent) this.#askParent(live, questions[0]!, parent);
    });
  }

  // ---------- secrets ----------

  /**
   * The `ask_user_secret` tool: asks the user for secrets in a card. The request carries names and
   * what each is for, never a value; the user types the values in the app, the engine stores them
   * in the workspace's secrets, and only the names come back (see answerSecrets).
   */
  async askSecret(live: LiveSession, input: AskSecretRequest, options: { signal?: AbortSignal } = {}): Promise<AskSecretReply> {
    if (!askCardsAllowed(live.record.mode)) {
      return { text: 'This session is in autopilot mode and has no ask_user_secret tool: ask the user in your reply for the secret you need, without asking them to paste it into the chat.' };
    }
    const raw = input.entries ?? [];
    const entries: SecretRequest['entries'] = [];
    const seen = new Set<string>();
    for (const item of raw) {
      const name = normalizeSecretName(item.name);
      if (seen.has(name)) continue;
      seen.add(name);
      const description = (item.description ?? '').trim();
      if (!description) throw fail(`${name} needs a short description of what it is for`, 400);
      const existing = this.#secrets.list(live.record.scopeId).find((secret) => secret.name === name);
      entries.push({ name, description, ...(existing ? { existingAt: existing.updatedAt } : {}) });
    }
    if (!entries.length) throw fail('a secret request needs at least one secret', 400);
    const request: SecretRequest = {
      id: shortId('s'),
      sessionId: live.record.id,
      ref: `S-${shortId('r').slice(2, 8)}`,
      entries,
      createdAt: nowIso(),
      answeredAt: null,
    };
    // No timeout: the turn waits for the user's card; stopping the turn settles it (abort / #settleWaiting).
    return new Promise<AskSecretReply>((resolve) => {
      let settled = false;
      const settle = (reply: AskSecretReply) => {
        if (settled) return;
        settled = true;
        live.secrets.delete(request.id);
        resolve(reply);
      };
      live.secrets.set(request.id, { request, resolve: settle });
      live.meta.secrets.push(request);
      this.#timeline.append(live.record.id, { kind: 'secret', id: `s_${request.id}`, at: request.createdAt, request });
      this.#hub.publish({ type: 'secret.asked', sessionId: live.record.id, request });
      this.#saveMeta(live.record, live.meta);
      live.record.state = 'needs';
      live.record.updatedAt = nowIso();
      this.#save();
      this.#publishSummary(live.record);
      options.signal?.addEventListener('abort', () => settle({ text: 'The user stopped the turn before saving the secrets.' }), { once: true });
    });
  }

  /**
   * The user submitted the secret card: values for the entries they filled (an empty or missing
   * value skips that secret; an existing one left blank is kept). Values go straight into the
   * workspace's SecretStore and are never written to the meta, the timeline or the event.
   */
  async answerSecrets(sessionId: string, requestId: string, values: Array<{ name: string; value: string }>): Promise<void> {
    const live = this.#live.get(sessionId);
    if (!live) throw fail('session is not open', 409);
    const pending = live.secrets.get(requestId);
    if (!pending) throw fail('that secret request is not waiting for an answer', 409);
    const given = new Map<string, string>();
    for (const item of values ?? []) {
      const name = String(item?.name ?? '').trim().toUpperCase();
      const value = typeof item?.value === 'string' ? item.value : '';
      if (name && value.trim()) given.set(name, value);
    }
    const saved: string[] = [];
    const skipped: string[] = [];
    for (const entry of pending.request.entries) {
      const value = given.get(entry.name);
      if (value !== undefined) {
        this.#secrets.set(entry.name, value, live.record.scopeId);
        saved.push(entry.name);
      } else if (entry.existingAt) {
        saved.push(entry.name);
      } else {
        skipped.push(entry.name);
      }
    }
    const at = nowIso();
    const request: SecretRequest = { ...pending.request, answeredAt: at, saved, skipped };
    live.meta.secrets = live.meta.secrets.map((item) => (item.id === request.id ? request : item));
    this.#timeline.replace(live.record.id, { kind: 'secret', id: `s_${request.id}`, at: request.createdAt, request });
    this.#hub.publish({ type: 'secret.answered', sessionId: live.record.id, requestId: request.id, saved, skipped });
    this.#saveMeta(live.record, live.meta);
    live.record.state = 'running';
    live.record.updatedAt = at;
    this.#save();
    this.#publishSummary(live.record);
    pending.resolve({ text: secretReplyText(request) });
  }

  /**
   * The session that started `record` (its sub-agent parent, or the session that
   * launched it) and can answer its questions now, or null when only the user can:
   * an archived or removed one, one that a foreground task call is blocked on, and
   * one that is itself waiting for an answer decide nothing yet.
   */
  #askerOf(record: SessionRecord): SessionRecord | null {
    const parentId = record.parentId ?? record.launchedBy;
    if (!parentId || parentId === record.id || record.parentWaits) return null;
    const parent = this.#records.get(parentId);
    if (!parent || parent.archivedAt || parent.stoppedBy) return null;
    if (!parent.cwd || !fs.existsSync(parent.cwd)) return null;
    if (this.#coordinated(parent.id)?.waitingOn) return null;
    return parent;
  }

  /** Hand a question to the session it was asked of; a failure leaves the user as the one to answer it. */
  #askParent(child: LiveSession, question: Question, parent: SessionRecord): void {
    const text = parentQuestion({
      child: { id: child.record.id, title: sessionLabel(child.record) },
      question: {
        ref: question.ref,
        question: question.question,
        context: question.context,
        choices: question.choices.map((choice) => choice.label),
      },
    });
    void this.#receiveSessionMessage(parent.id, text, 'app', this.#senderOf(child.record), { parentQuestion: true }).catch((error: unknown) => {
      console.error(`[session] could not ask session ${parent.id}: ${messageOf(error)}`);
      this.#retargetQuestion(child, question);
    });
  }

  /** The ask failed: the question is the user's again, as the card they are shown says. */
  #retargetQuestion(child: LiveSession, question: Question): void {
    question.askedOf = null;
    this.#saveMeta(child.record, child.meta);
    this.#updateItem(child.record.id, `q_${question.id}`, (item) => (item.kind === 'question' ? { ...item, question } : item));
    this.#hub.publish({ type: 'question.asked', sessionId: child.record.id, question });
  }

  async answer(sessionId: string, questionId: string, answer: string, attachments: AttachmentRef[] = []): Promise<void> {
    const live = this.#live.get(sessionId);
    if (!live) throw fail('session is not open', 409);
    const pending = live.questions.get(questionId);
    if (!pending) throw fail('that question is not waiting for an answer', 409);
    const text = answer.trim();
    if (!text && attachments.length === 0) throw fail('the answer is empty', 400);
    attachments = this.numberAttachments(sessionId, attachments).attachments;
    // The single-answer route answers one question; answering a question of a batch submits that batch,
    // with the questions it did not answer reported to the agent as left blank.
    await this.#submitAnswers(live, pending.batch, [{ questionId, answer: text, attachments }]);
  }

  /**
   * What the question wizard sends: the answers so far (`submit: false`) as the user moves between
   * questions, and the whole batch (`submit: true`) on Submit. Drafts are kept on the questions so a
   * reload still shows what the user typed; only the submit resolves the ask_user call, once, with
   * one result for the whole batch.
   */
  async answerBatch(sessionId: string, answers: QuestionAnswer[], options: { submit: boolean }): Promise<void> {
    const live = this.#live.get(sessionId);
    if (!live) throw fail('session is not open', 409);
    if (!answers.length) throw fail('the answers are empty', 400);
    const pending = live.questions.get(answers[0]!.questionId);
    if (!pending) throw fail('that question is not waiting for an answer', 409);
    if (!options.submit) {
      this.#recordDrafts(live, pending.batch, answers);
      return;
    }
    await this.#submitAnswers(live, pending.batch, answers);
  }

  /** Keeps the wizard's answers on its questions (not answered yet), so a reload or another window reads them back. */
  #recordDrafts(live: LiveSession, batch: Question[], answers: QuestionAnswer[]): void {
    const given = new Map(answers.map((item) => [item.questionId, item]));
    for (const question of batch) {
      const answer = given.get(question.id);
      if (!answer) continue;
      question.draftAnswer = answer.answer.trim();
      if (answer.attachments?.length) question.draftAttachments = answer.attachments;
      else delete question.draftAttachments;
      this.#updateQuestion(live, question);
    }
    this.#saveMeta(live.record, live.meta);
    this.#hub.publish({ type: 'question.drafted', sessionId: live.record.id, questions: batch });
  }

  /**
   * Marks every question of the call answered with what the user gave (a question missing from
   * `answers` is left blank for the agent) and hands the tool call its one result.
   */
  async #submitAnswers(live: LiveSession, batch: Question[], answers: QuestionAnswer[]): Promise<void> {
    const pending = live.questions.get(batch[0]!.id);
    if (!pending) throw fail('that question is not waiting for an answer', 409);
    const given = new Map(answers.map((item) => [item.questionId, item]));
    const first = given.get(batch[0]!.id);
    const text = (first?.answer ?? '').trim();
    if (batch.length === 1 && !pending.raw && !text && !first?.attachments?.length) throw fail('the answer is empty', 400);
    // The agent reads references in the answers as it does in a prompt: with the table of what they mean. The thread keeps the raw text.
    const sources = this.refSources(live.record.scopeId, live.record.cwd, live.record.id);
    const forAgent = new Map<string, QuestionAnswer>();
    for (const [id, item] of given) forAgent.set(id, { ...item, answer: await withReferenceTable(item.answer ?? '', sources) });
    const agentFirst = forAgent.get(batch[0]!.id);
    const agentText = (agentFirst?.answer ?? '').trim();
    // One unanswered question keeps exactly the tool result it always had; a batch gets one summary.
    const reply = pending.raw
      ? {
        text,
        images: [] as AskUserReply['images'],
        answers: batch.map((question) => (given.get(question.id)?.answer ?? '').trim()),
      }
      : batch.length === 1
        ? await this.#answerReply(agentText, agentFirst?.attachments ?? [])
        : await this.#batchReply(batch, forAgent);
    const at = nowIso();
    for (const question of batch) {
      const answer = given.get(question.id);
      this.#markAnswered(live, question, (answer?.answer ?? '').trim(), null, answer?.attachments ?? [], at);
    }
    live.record.state = 'running';
    live.record.updatedAt = at;
    // Settings picked in the question card are put in force once, with the answer; the thread keeps the trace.
    await this.#applyPendingConfig(live, 'apply-now');
    this.#save();
    this.#publishSummary(live.record);
    pending.resolve(reply);
  }

  /**
   * A session answering a question one it launched asked it (ask_user with
   * ask="parent"). The answer is that session's tool result; the answerer hears
   * what it answered, and the user can no longer be needed for that question.
   */
  async answerQuestion(answeringId: string, input: { sessionId: string; answer: string }): Promise<string> {
    const asking = this.#records.get(input.sessionId);
    const answering = this.#records.get(answeringId);
    if (!asking) throw fail('there is no session with this id', 404);
    if (!answering) throw fail('this session is gone', 409);
    const live = this.#live.get(asking.id);
    const pending = live
      ? [...live.questions.values()].find((item) => item.question.askedOf?.sessionId === answeringId)
      : undefined;
    if (!live || !pending) throw fail(`"${oneLine(sessionLabel(asking), 80)}" is not waiting for an answer from this session`, 409);
    const text = input.answer.trim();
    if (!text) throw fail('the answer is empty', 400);
    this.#settleQuestion(live, pending, text, { text: sessionAnswer({ id: answering.id, title: sessionLabel(answering) }, text), images: [] }, this.#senderOf(answering));
    return `Answered "${oneLine(sessionLabel(asking), 80)}" (${asking.id}): ${oneLine(text, 200)}. It carries on with that answer as its tool result.`;
  }

  /** Marks a waiting question answered and hands its reply to the tool call that is waiting. */
  #settleQuestion(
    live: LiveSession,
    pending: PendingQuestion,
    answer: string,
    reply: AskUserReply,
    answeredBy: MessageSender | null,
    attachments: AttachmentRef[] = [],
  ): void {
    this.#markAnswered(live, pending.question, answer, answeredBy, attachments, nowIso());
    live.record.state = 'running';
    this.#save();
    this.#publishSummary(live.record);
    pending.resolve(reply);
  }

  /** Records the answer on a question, draws it in the thread and tells the app, without resolving the call. */
  #markAnswered(
    live: LiveSession,
    question: Question,
    answer: string,
    answeredBy: MessageSender | null,
    attachments: AttachmentRef[],
    at: string,
  ): void {
    question.answer = answer;
    question.answeredAt = at;
    if (answeredBy) question.answeredBy = answeredBy;
    if (attachments.length) question.answerAttachments = attachments;
    else delete question.answerAttachments;
    delete question.draftAnswer;
    delete question.draftAttachments;
    this.#updateQuestion(live, question);
    this.#saveMeta(live.record, live.meta);
    this.#hub.publish({
      type: 'question.answered',
      sessionId: live.record.id,
      questionId: question.id,
      answer,
      ...(attachments.length ? { attachments } : {}),
      ...(answeredBy ? { answeredBy } : {}),
    });
  }

  /** The same question object, in the session's stored metadata and in the place it is drawn. */
  #updateQuestion(live: LiveSession, question: Question): void {
    live.meta.questions = live.meta.questions.map((item) => (item.id === question.id ? question : item));
    this.#timeline.replace(live.record.id, { kind: 'question', id: `q_${question.id}`, at: question.createdAt, question });
  }

  /** The tool result the agent gets: the answer, attached file contents and attached images. */
  async #answerReply(answer: string, attachments: AttachmentRef[]): Promise<AskUserReply> {
    const images = await this.#imagesOf(attachments);
    const files = await this.#attachmentsText(attachments);
    const parts = [answer ? `The user answered: ${answer}` : 'The user answered with attachments and no text.'];
    if (files) parts.push(`<attached_files>\n${files}\n</attached_files>`);
    return { text: parts.join('\n\n'), images };
  }

  /**
   * The tool result of a batch: each question with the answer it got, a note for the ones left
   * blank, and the files attached to the answers.
   */
  async #batchReply(batch: Question[], given: Map<string, QuestionAnswer>): Promise<AskUserReply> {
    const images: AskUserReply['images'] = [];
    const files: string[] = [];
    const rows = batch.map((question, index) => {
      const answer = given.get(question.id);
      const text = (answer?.answer ?? '').trim();
      const attachments = answer?.attachments ?? [];
      const said = text || (attachments.length ? 'attachments only' : '(left blank)');
      const names = attachments.map((item) => item.name).join(', ');
      return `${index + 1}. ${question.question}\n   → ${said}${names ? ` (${names})` : ''}`;
    });
    for (const question of batch) {
      const attachments = given.get(question.id)?.attachments ?? [];
      images.push(...(await this.#imagesOf(attachments)));
      const text = await this.#attachmentsText(attachments);
      if (text) files.push(text);
    }
    const parts = [`The user answered these ${batch.length} questions:`, rows.join('\n')];
    if (files.length) parts.push(`<attached_files>\n${files.join('\n\n')}\n</attached_files>`);
    return { text: parts.join('\n\n'), images };
  }

  // ---------- approvals ----------

  async #requestApproval(live: LiveSession | null, request: PermissionRequest): Promise<ApprovalOutcome> {
    if (!live) return 'deny';
    // A hook's hidden run has nobody to answer a card: what would ask is refused (AGENTIC-HOOKS.md H13).
    if (live.record.hookRun) return { refused: 'it needs an approval, and a hook run has nobody to ask' };
    if (this.#hooks?.any('approval-requested', live.record.scopeId)) {
      const tool = this.#hookTool(request.toolName, request.input);
      const hooked = await this.#fireHooks(live.record, { trigger: 'approval-requested', tool, text: `${tool.command ?? ''}\n${request.title}` });
      this.#hookNotes(live, hooked.context);
      if (hooked.deny) {
        this.#noticeRefusal(live, `Agentic hook: ${hooked.deny.reason}`);
        return { refused: `an agentic hook refused it: ${hooked.deny.reason}` };
      }
      if (hooked.allow) return 'allow_once';
    }
    // Headless: a run with no client turn attached (child, launched or background) has nobody to ask.
    // A client that sends a turn to such a session is asked like anywhere else (ADR-0047).
    if (this.#headless && !this.#headless.hasTurn(live.record.id)) return 'allow_once';
    const approval: Approval = {
      id: shortId('ap'),
      sessionId: live.record.id,
      runId: live.runId ?? '',
      callId: request.callId,
      toolName: request.toolName,
      title: request.title,
      args: request.input,
      ...(request.reason ? { reason: request.reason } : {}),
      createdAt: nowIso(),
      decision: null,
    };
    // No timeout, like ask_user: a card left while the user is away waits for them (the session shows
    // "needs you" and notifies) instead of being denied in their name, which told the agent to give up.
    // The ways out are the user's answer or stopping the turn.
    return new Promise<ApprovalDecision>((resolve) => {
      live.approvals.set(approval.id, {
        approval,
        resolve: (decision) => {
          live.approvals.delete(approval.id);
          resolve(decision);
        },
      });
      live.meta.approvals.push(approval);
      this.#saveMeta(live.record, live.meta);
      this.#timeline.append(live.record.id, { kind: 'approval', id: `a_${approval.id}`, at: nowIso(), approval });
      live.record.state = 'needs';
      this.#save();
      this.#publishSummary(live.record);
      this.#hub.publish({ type: 'approval.asked', sessionId: live.record.id, approval });
    });
  }

  decide(sessionId: string, approvalId: string, decision: ApprovalDecision): void {
    const live = this.#live.get(sessionId);
    if (!live) throw fail('session is not open', 409);
    const pending = live.approvals.get(approvalId);
    if (!pending) throw fail('that approval is not waiting', 409);
    pending.approval.decision = decision;
    // The user let one through: the classifier's run of blocks is over.
    if (decision !== 'deny') this.#autoTally.approvedByUser(sessionId);
    if (decision === 'allow_session') live.sessionAllowed.add(pending.approval.toolName);
    if (decision === 'allow_always') {
      // Global: the tool is allowed for every session, whatever mode each one runs.
      const policy: ApprovalPolicy = this.#settings.get().approvalPolicy;
      const alwaysAllow = [...new Set([...policy.alwaysAllow, pending.approval.toolName])];
      this.#settings.save({ approvalPolicy: { ...policy, alwaysAllow } });
    }
    live.meta.approvals = live.meta.approvals.map((approval) => (approval.id === approvalId ? pending.approval : approval));
    this.#saveMeta(live.record, live.meta);
    this.#timeline.replace(sessionId, { kind: 'approval', id: `a_${approvalId}`, at: pending.approval.createdAt, approval: pending.approval });
    live.record.state = 'running';
    this.#save();
    this.#publishSummary(live.record);
    this.#hub.publish({ type: 'approval.resolved', sessionId, approvalId, decision });
    pending.resolve(decision);
  }

  // ---------- config ----------

  async configure(
    sessionId: string,
    patch: {
      model?: string | null;
      thinking?: string | null;
      contextLimit?: number | null;
      contextTier?: ContextTier | null;
      mode?: string | null;
      presetId?: string | null;
      skills?: string[];
      approvals?: ApprovalMode | null;
      /** Smart compact (ADR-0096) on or off for this session; takes effect from the next prompt and leaves no line in the thread. */
      smartCompact?: boolean;
      /**
       * `defer`: remember the model and apply it to the next prompt, leaving the running
       * turn on the model it started with. `now` (the default): apply it immediately.
       */
      modelTiming?: 'now' | 'defer';
      /**
       * Apply now: stop the running turn, put the settings picked during it in force, and
       * send the continue-where-you-stopped prompt so the work resumes with them.
       */
      applyNow?: boolean;
    },
  ): Promise<SessionSummary> {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    const wasRunning = this.#live.get(sessionId)?.running === true;
    if (patch.applyNow) {
      // Apply now: stop the turn first, so its picks do not wait for the prompt after it;
      // the work resumes at the end of this call, on the new settings.
      if (wasRunning) await this.abort(sessionId, 'apply-now');
      const stopped = this.#live.get(sessionId);
      if (stopped) {
        await this.#applyPendingModel(stopped, 'apply-now');
        await this.#applyFusionTier(stopped);
        await this.#applyPendingConfig(stopped, 'apply-now');
      }
    }
    // Settings picked while a turn runs are recorded now but only in force on the next prompt.
    const running = this.#live.get(sessionId)?.running === true;
    const before = {
      model: record.model,
      thinking: record.thinking,
      contextLimit: record.contextLimit ?? null,
      contextTier: record.contextTier ?? null,
      mode: parseSessionMode(record.mode) ?? DEFAULT_SESSION_MODE,
      presetId: record.presetId,
      skills: [...record.skills],
      approvals: record.approvals ?? null,
    };
    const changes: ConfigChange[] = [];
    /** The pick the model whitelist refused, when this call had to fall back to an allowed model. */
    let coerceFrom: string | null = null;
    /** Every field this call changed, in the order it changed them; the trace keeps that order. */
    const recordChange = (change: ConfigChange) => changes.push(change);
    if (patch.contextLimit !== undefined || patch.contextTier !== undefined) {
      if (record.backend === 'copilot') {
        if (patch.contextLimit !== undefined) throw fail('Copilot uses context tiers, not token limits.', 400);
        const tier = patch.contextTier;
        if (tier !== 'default' && tier !== 'long_context') throw fail('Unknown context tier.', 400);
        const live = this.#live.get(sessionId) ?? await this.#ensureLive(record);
        if (!live.copilot) throw fail('the Copilot session is not open', 409);
        if (running) {
          // Recorded now, put on the CLI before the next prompt (or by Apply now).
          record.contextTier = tier;
        } else {
          try {
            await live.copilot.setContextTier(tier);
          } catch (error) {
            throw fail(`Copilot could not select that context size: ${messageOf(error)}`, 400);
          }
          Object.assign(record, live.copilot.contextSelection());
        }
      } else {
        if (patch.contextTier !== undefined) throw fail('PI uses token limits, not context tiers.', 400);
        if (!this.#models.runtime) await this.#models.whenReady().catch(() => undefined);
        const model = this.#models.find(patch.model ?? record.model);
        let capped: unknown;
        try {
          capped = withContextLimit(model, patch.contextLimit);
          if (!capped) throw new Error('Model not found.');
        } catch (error) {
          throw fail(messageOf(error), 400);
        }
        const live = this.#live.get(sessionId) ?? await this.#ensureLive(record);
        if (!live.session) throw fail('the PI session is not open', 409);
        if (!running) {
          await live.session.setModel(capped as never);
          live.session.settingsManager.applyOverrides({
            compaction: { reserveTokens: patch.contextLimit == null ? 16_384 : Math.min(16_384, Math.floor(patch.contextLimit / 4)) },
          });
        }
        record.contextLimit = patch.contextLimit ?? null;
        record.contextWindow = (capped as { contextWindow: number }).contextWindow;
        this.#setContext(record, record.contextTokens ?? 0, record.contextWindow);
      }
    }
    if (patch.mode) {
      const mode = parseSessionMode(patch.mode);
      if (!mode) throw fail(`Unknown mode: ${patch.mode}`, 400);
      if (mode !== before.mode) {
        record.mode = mode;
        recordChange({ field: 'mode', from: before.mode, to: mode, applied: !running });
      }
    }
    if (patch.presetId && patch.presetId !== record.presetId) {
      if (leadRole(record)) throw fail('A Workspace Master or Change Master keeps its own persona.', 409);
      const wanted = this.preset(patch.presetId, record.cwd, record.scopeId);
      if (wanted.id !== patch.presetId) throw fail(`Unknown persona: ${patch.presetId}`, 400);
      // In force from the next prompt (#applyPersona): PI and the CLI both take a persona only between turns.
      // A session greeted before the engine kept this heard the persona it has now.
      if (record.copilotGreeted) record.copilotPersona ??= before.presetId;
      record.presetId = patch.presetId;
      recordChange({ field: 'preset', from: before.presetId, to: patch.presetId, applied: !running });
    }
    if (patch.approvals !== undefined) {
      if (patch.approvals && !APPROVAL_MODES.has(patch.approvals)) throw fail(`Unknown approval mode: ${patch.approvals}`);
      if ((patch.approvals ?? null) !== before.approvals) {
        record.approvals = patch.approvals ?? null;
        recordChange({ field: 'approvals', from: before.approvals ?? 'settings', to: record.approvals ?? 'settings', applied: !running });
      }
    }
    if (patch.smartCompact !== undefined) {
      if (typeof patch.smartCompact !== 'boolean') throw fail('smartCompact must be true or false.', 400);
      record.smartCompact = patch.smartCompact ? undefined : false;
    }
    if (patch.skills) {
      record.skills = patch.skills;
      this.#logSkills(record, patch.skills.filter((name) => !before.skills.includes(name)), 'picked');
      const same = patch.skills.length === before.skills.length && patch.skills.every((name) => before.skills.includes(name));
      if (!same) {
        recordChange({
          field: 'skills',
          from: before.skills.length ? before.skills.join(', ') : null,
          to: patch.skills.length ? patch.skills.join(', ') : 'automatic',
          applied: !running,
        });
      }
    }
    if (patch.thinking) {
      const thinking = modelThinking(record.model, THINKING.has(patch.thinking) ? patch.thinking : record.thinking);
      record.thinking = thinking;
      const live = this.#live.get(sessionId);
      // PI reads the level when it builds each request, so the running turn takes it too: the snapshot follows.
      if (live?.settings) live.settings.thinking = thinking;
      // Fusion uses the launch tier. Legacy Auto has no effort setting.
      if (live?.copilot) {
        if (record.model === 'copilot/fusion') {
          if (!running) await this.#applyFusionTier(live, before.thinking);
        } else if (live.copilot.currentModelId() !== 'auto') {
          try {
            await live.copilot.setEffort(effortFromThinking(thinking) ?? thinking);
          } catch (error) {
            throw fail(`The Copilot model does not accept that reasoning effort: ${messageOf(error)}`, 400);
          }
        }
      } else if (live?.session) {
        live.session.setThinkingLevel(thinking as never);
      }
    }
    if (patch.model) {
      // Resolve and apply before writing the record: a model the backend refuses must not
      // be recorded as the session's model.
      const settingsNow = this.#settings.get();
      const backend = record.backend ?? 'openrouter';
      const offered = await this.#catalogueOf(backend);
      const picked = pickAllowedModel({
        settings: settingsNow,
        backend,
        catalog: offered.map((entry) => `${entry.provider}/${entry.id}`),
        wanted: patch.model,
      });
      const chosen = picked.ref ?? patch.model;
      if (picked.coercedFrom) {
        console.warn(`[session] ${coercionNote(backend, picked)}`);
        coerceFrom = picked.coercedFrom;
      }
      const copilotModel = record.backend === 'copilot' ? this.#copilot.findModel(chosen) : null;
      if (record.backend === 'copilot' && !copilotModel) throw fail(`Model not found: ${chosen}`);
      const piModel = record.backend === 'copilot' ? null : this.#models.find(chosen);
      if (record.backend !== 'copilot' && !piModel) throw fail(`Model not found: ${chosen}`);
      const reference = copilotModel
        ? `copilot/${copilotModel.id}`
        : `${(piModel as { provider: string }).provider}/${(piModel as { id: string }).id}`;
      const contextWindow = copilotModel
        ? copilotModel.contextWindow
        : (piModel as { contextWindow?: number }).contextWindow;
      if (patch.modelTiming === 'defer') {
        // The running turn keeps the model it started with; `#startRun` applies this. Picking the model that is
        // already in force again leaves nothing to wait for.
        record.pendingModel = reference === record.model ? null : reference;
      } else {
        record.pendingModel = null;
        const live = this.#live.get(sessionId) ?? (await this.#ensureLive(record));
        if (copilotModel) {
          if (!live.copilot) throw fail('the Copilot session is not open', 409);
          try {
            await this.#selectCopilotModel(live, copilotModel.id);
          } catch (error) {
            throw fail(`Copilot could not select that model: ${messageOf(error)}`, 400);
          }
        } else {
          if (!live.session) throw fail('the PI session is not open', 409);
          const capped = withContextLimit(piModel, record.contextLimit);
          await live.session.setModel(capped as never);
        }
        record.model = reference;
        if (live.settings) live.settings.model = reference;
        record.contextWindow = record.backend === 'copilot'
          ? windowOf(copilotModel, live.copilot?.contextSelection().contextTier) ?? contextWindow ?? record.contextWindow ?? null
          : record.contextLimit ?? contextWindow ?? record.contextWindow ?? null;
      }
    } else if (patch.model === null) {
      // Clearing the pick drops a deferred one too, so a pending model cannot outlive it.
      record.pendingModel = null;
    }
    // Fusion alone needs a different process, so a running turn keeps its original tier.
    if (patch.thinking && record.thinking !== before.thinking) recordChange({ field: 'effort', from: before.thinking ?? null, to: record.thinking, applied: !running || record.model !== 'copilot/fusion' });
    if (patch.model && (record.model !== before.model || record.pendingModel || coerceFrom)) {
      const deferred = record.pendingModel ?? null;
      const to = deferred ?? record.model;
      // A refused pick names itself as what was asked for, so the thread's row says why the session did not move there.
      if (to && (to !== before.model || coerceFrom)) recordChange({ field: 'model', from: coerceFrom ?? before.model ?? null, to: to, applied: !deferred });
    }
    if ((record.contextLimit ?? null) !== before.contextLimit || (record.contextTier ?? null) !== before.contextTier) {
      const label = (limit: number | null, tier: string | null) => tier ?? (limit ? `${limit.toLocaleString('en-US')} tokens` : 'model maximum');
      recordChange({ field: 'context', from: label(before.contextLimit, before.contextTier), to: label(record.contextLimit ?? null, record.contextTier ?? null), applied: !running });
    }
    // What a running turn still has to pick up: only the fields that are not in force yet. Effort and a
    // model applied now already reached the live session, so the running turn has them and they are not
    // pending; mode, skills, approvals, preset and a deferred model wait for the next prompt.
    const picked = running ? changes.filter((change) => !change.applied) : [];
    if (picked.length) {
      // One entry per field, and a pick that goes back to the value in force clears it: the marker follows the value.
      const merged = mergePending(record.pendingConfig ?? [], picked);
      record.pendingConfig = merged.length ? merged : null;
      record.pendingSince = merged.length ? record.pendingSince ?? nowIso() : null;
    }
    // The thread keeps one trace: the deliberate Apply now that stopped the turn to put these picks in force. Every
    // other change is already said by the pickers, their marks and the pill, and says nothing about the work — and an
    // Apply now with nothing running stopped nothing, so it writes no line either.
    if (patch.applyNow && wasRunning && changes.length) this.#appendConfig(sessionId, changes, 'apply-now');
    if (patch.model || patch.thinking || patch.contextLimit !== undefined || patch.contextTier !== undefined) this.#remember(record);
    record.updatedAt = nowIso();
    this.#save();
    this.#publishSummary(record);
    if (patch.applyNow && wasRunning) {
      // The stop interrupted the work: pick it up where it stopped, on the settings just applied.
      try {
        await this.retry(sessionId);
      } catch (error) {
        // The stop was deliberate but the work did not continue: report it as the user's own stop, so the thread
        // offers Resume instead of pretending nothing happened.
        record.stoppedBy = 'user';
        this.#save();
        this.#publishSummary(record);
        this.#hub.publish({
          type: 'notice',
          sessionId,
          level: 'warn',
          text: `The turn was stopped and the settings applied, but it could not continue: ${messageOf(error)}`,
        });
      }
    }
    return this.summary(record);
  }

  // ---------- lifecycle ----------

  async rename(sessionId: string, title: string, options: { byUser?: boolean } = {}): Promise<void> {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    if (record.openspec?.stage) throw fail('An OpenSpec stage session has no name to change.', 409);
    // The Workspace Master is known by its role; a Change Master carries the title of the feature it drives.
    if (leadRole(record) === 'workspace-master') throw fail('The Workspace Master has no name to change: its role is its label.', 409);
    // A Change Master's name is the feature it drives: its own agent picks it through rename_session, so the user
    // has nothing to rename here.
    if (options.byUser && leadRole(record) === 'change master') {
      throw fail('A Change Master is named after the feature it drives, not by the user: its own agent names it.', 409);
    }
    record.title = title.trim().slice(0, 120) || record.title;
    if (options.byUser) record.titleEdited = true;
    record.updatedAt = nowIso();
    this.#save();
    this.#publishSummary(record);
  }

  /**
   * The emoji a session is shown with, chosen by the agent through
   * `set_session_emoji`. Anything that is not an emoji is refused, so a typo
   * cannot become the session's face.
   */
  setEmoji(sessionId: string, value: string): SessionSummary {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    if (leadRole(record)) throw fail('A Workspace Master or Change Master has no emoji: its role is its label.', 409);
    const emoji = firstEmoji(value);
    if (!emoji) throw fail('Pass one emoji, e.g. 🛠️: a letter, a word or punctuation is not an emoji.', 400);
    if (record.emoji !== emoji) {
      record.emoji = emoji;
      record.updatedAt = nowIso();
      this.#save();
      this.#publishSummary(record);
    }
    return this.summary(record);
  }

  /**
   * Archives or restores a session. The Workspace Master and the Change Masters are
   * always kept: a lead is never archived, not even by the engine itself (ADR-0023).
   * Restoring a lead archived under the earlier rule stays allowed.
   */
  async archive(sessionId: string, archived: boolean, options: { system?: boolean; why?: string } = {}): Promise<void> {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    if (archived && leadRole(record)) throw fail(LEAD_KEPT, 409);
    if (!archived === !record.archivedAt) return;
    record.archivedAt = archived ? nowIso() : null;
    // Who put it away, kept with the record: an unexplained archive costs a report like this one to find again.
    record.archivedWhy = archived ? options.why ?? 'caller' : undefined;
    record.updatedAt = nowIso();
    if (archived) console.debug(`[sessions] archived ${record.id} (${record.archivedWhy})`);
    this.#save();
    this.#publishSummary(record);
    if (archived) {
      void this.#background.stopAll(record.id);
      this.#fireHooksLater(record, { trigger: 'session-end', reply: record.lastResult ?? '', text: record.lastResult ?? '' });
      this.#hooks?.forget(record.id);
    } else if (this.#meta(record).inbox.length) void this.#deliverInbox(record);
  }

  /**
   * An OpenSpec change folder was renamed: every session of the change follows it (its tag, and its name when that
   * carries the old one). Returns the sessions that moved.
   */
  rebindChange(scopeId: string, from: string, to: string): string[] {
    const moved: SessionRecord[] = [];
    for (const record of this.#records.values()) {
      if (record.scopeId !== scopeId || record.openspec?.change !== from) continue;
      record.openspec = { ...record.openspec, change: to };
      if (record.title?.includes(from)) record.title = record.title.split(from).join(to);
      record.updatedAt = nowIso();
      moved.push(record);
    }
    if (moved.length) {
      this.#save();
      for (const record of moved) this.#publishSummary(record);
    }
    return moved.map((record) => record.id);
  }

  /** Its worktree was removed: the session stays readable, without a checkout to run in. */
  async detachWorktree(sessionId: string): Promise<void> {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    record.worktree = null;
    record.updatedAt = nowIso();
    this.#save();
    this.#publishSummary(record);
  }

  /** Removes an ordinary session for good. A lead is never deleted (ADR-0023): its history can be cleared instead. */
  async remove(sessionId: string): Promise<void> {
    const record = this.#records.get(sessionId);
    if (!record) return;
    if (leadRole(record)) throw fail(LEAD_KEPT, 409);
    this.#autoTally.forget(sessionId);
    this.#autoAllowed.forget(sessionId);
    // A cascade can never take a lead either: a lead is kept whatever points at it.
    for (const child of this.records().filter((item) => item.parentId === sessionId && !leadRole(item))) {
      await this.remove(child.id);
    }
    // The hidden runs of its hooks and its side chat go with it.
    for (const run of [...this.#records.values()].filter((item) => (item.hookRun?.sessionId === sessionId || item.sideOf === sessionId) && !leadRole(item))) {
      await this.remove(run.id);
    }
    await this.#dropBackground(sessionId);
    this.#costs.closeCopilot(record);
    this.#notifyRemoved(record, 'deleted');
    if (!record.archivedAt && !record.sideOf) this.#fireHooksLater(record, { trigger: 'session-end', reply: record.lastResult ?? '', text: record.lastResult ?? '' });
    this.#hooks?.forget(record.id);
    this.#turnStartedAt.delete(record.id);
    const live = this.#live.get(sessionId);
    if (live) {
      live.unsubscribe();
      if (live.session) live.session.dispose();
      if (live.copilot) await this.#copilot.deleteSession(live.copilot.id);
      this.#live.delete(sessionId);
    }
    // Its artifacts stay with the repo (marked orphan); old ones are moved there first.
    this.#meta(record);
    this.#records.delete(sessionId);
    this.#metas.delete(sessionId);
    this.#planWatches.delete(sessionId);
    this.#save();
    this.#flush();
    void this.#ui?.closeSession(sessionId);
    fs.rmSync(this.#metaFile(sessionId), { force: true });
    fs.rmSync(paths.sessionArtifacts(sessionId), { recursive: true, force: true });
    this.#artifacts.announce(record.scopeId);
    this.#timeline.remove(sessionId);
  }

  /**
   * Clears a session's conversation in place (ADR-0023): the same record stays — its id, title, scope, OpenSpec change
   * tag, preset, skills and settings — with an empty thread and no pending cards, queue or goal, and the next message
   * starts a fresh agent conversation. A running turn is stopped first; the old conversation's sub-agents and hidden
   * hook runs go with it, while its published artifacts stay. Its own cost, credits and token totals reset to zero
   * (ADR-0051); a feature module that keeps spend (OpenSpec, per change) is told before they are zeroed.
   */
  async clearHistory(sessionId: string): Promise<SessionSummary> {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    if (this.#live.get(sessionId)) await this.abort(sessionId);
    // Sub-agents and hidden hook runs of the old conversation go with it; a lead is never removed.
    for (const child of this.records().filter((item) => item.parentId === sessionId && !leadRole(item))) {
      await this.remove(child.id);
    }
    for (const run of [...this.#records.values()].filter((item) => (item.hookRun?.sessionId === sessionId || item.sideOf === sessionId) && !leadRole(item))) {
      await this.remove(run.id);
    }
    // Told while the totals and the Copilot conversation are still there: a feature module keeps the old spend if it counts it.
    await this.#dropBackground(sessionId);
    this.#costs.closeCopilot(record);
    this.#notifyRemoved(record, 'cleared');
    // Drop the live runtime and its backend conversation, so the next message opens a new one on this same record.
    const live = this.#live.get(sessionId);
    const copilotId = live?.copilot?.id ?? record.copilotSessionId ?? null;
    if (live) {
      live.unsubscribe();
      if (live.session) live.session.dispose();
      this.#live.delete(sessionId);
    }
    if (copilotId) await this.#copilot.deleteSession(copilotId).catch(() => undefined);
    this.#turnStartedAt.delete(sessionId);
    this.#planWatches.delete(sessionId);
    this.#recovering.delete(sessionId);
    this.#failureLead.delete(sessionId);
    this.#waits.remove(sessionId);
    this.#waiting.delete(sessionId);
    this.#hooks?.cancel(sessionId);
    this.#hooks?.forget(sessionId);
    void this.#ui?.closeSession(sessionId);
    // The transcript and the conversation-bound metadata go; published artifacts and attachment numbers stay.
    this.#timeline.clear(sessionId);
    const meta = this.#meta(record);
    meta.questions = [];
    meta.secrets = [];
    meta.approvals = [];
    meta.subagents = [];
    meta.queue = [];
    meta.inbox = [];
    meta.plan = emptyPlan();
    meta.turns = [];
    this.#saveMeta(record, meta);
    // Per-conversation state resets; the record's identity, settings and artifacts stay, its own spend does not (ADR-0051).
    record.state = 'idle';
    record.stoppedBy = null;
    record.lastResult = null;
    record.requestAt = null;
    record.lastTurnEndedAt = null;
    record.pendingModel = null;
    record.pendingConfig = null;
    record.pendingSince = null;
    record.taintedBy = undefined;
    record.recoveries = null;
    record.modeAnnounced = undefined;
    record.skillsSent = undefined;
    record.skillsReinject = undefined;
    record.contextBase = undefined;
    record.trimmedThrough = undefined;
    record.piFile = null;
    record.piRecap = undefined;
    record.piRecapReason = null;
    record.copilotSessionId = null;
    record.copilotGreeted = false;
    record.copilotPersona = undefined;
    record.copilotRecap = undefined;
    record.copilotRecapReason = null;
    record.copilotRewound = false;
    record.contextTokens = 0;
    record.compactions = 0;
    record.costsSince = nowIso();
    record.costHint = null;
    record.costUsd = 0;
    record.credits = null;
    record.copilotCreditsBefore = undefined;
    record.tokens = 0;
    record.inputTokens = 0;
    record.outputTokens = 0;
    record.cacheReadTokens = 0;
    record.cacheWriteTokens = 0;
    record.updatedAt = nowIso();
    this.#save();
    this.#flush();
    this.#publishSummary(record);
    return this.summary(record);
  }

  // ---------- sub-agents ----------

  async spawnSubagent(parent: LiveSession, request: SubagentRequest, signal?: AbortSignal): Promise<SubagentResult> {
    const depth = (parent.record.depth ?? 0) + 1;
    if (depth > MAX_SUBAGENT_DEPTH) {
      return { childId: '', ok: false, text: 'Sub-agents cannot start more sub-agents this deep. Do the work here instead.' };
    }
    // Parallel task calls check this at the same moment: count the children still being created too.
    const spawning = this.#spawning.get(parent.record.id) ?? 0;
    const running = this.records().filter((record) => record.parentId === parent.record.id && this.#live.get(record.id)?.running).length;
    if (running + spawning >= MAX_SUBAGENTS_PER_SESSION) {
      return { childId: '', ok: false, busy: true, text: `Too many sub-agents are running (${MAX_SUBAGENTS_PER_SESSION}). Wait for one to finish.` };
    }
    const scope = this.#scopes.get(parent.record.scopeId);
    if (!scope) return { childId: '', ok: false, text: 'The scope of this session is gone.' };
    const name = request.name?.trim() || 'sub-agent';
    const parentPreset = this.#presetFor(parent.record);
    // A limited persona keeps its limits in the sub-agent (the read-only and checker gates, or a custom one); the
    // Workspace Master's coordination prompt belongs to the lead itself, so its sub-agents stay explorers.
    const restrictedPreset = parentPreset.id !== 'workspace-master'
      && ((parentPreset.tools?.length ?? 0) > 0 || (parentPreset.excludeTools?.length ?? 0) > 0);
    const presetId = request.readOnly ? 'read-only' : (request.preset ?? (restrictedPreset ? parentPreset.id : 'explorer'));
    // A child session follows the active backend, never the one its parent was started on: a session started after the
    // backend changed must not drag a Copilot runtime back into use (or a PI one when Copilot is active).
    const backend: BackendId = this.activeBackend();
    const parentModel = parent.record.backend === backend ? (parent.record.model ?? null) : null;
    let choices: ReturnType<SessionHost['validChoices']>;
    try {
      choices = this.validChoices({ model: request.model, effort: request.effort }, backend);
    } catch (error) {
      return { childId: '', ok: false, text: messageOf(error) };
    }
    let inheritedModel = parentModel;
    // Defaulting a child that ran another model to Fusion starts it at High (ADR-0092, ADR-0105), not at the
    // parent model's effort tier: an explicit model or effort from the caller stays.
    let fusionDefault = false;
    if (!choices.model && backend === 'copilot' && parentModel !== 'copilot/fusion') {
      try {
        const fusion = this.validChoices({ model: 'copilot/fusion' }, backend);
        if (fusion.model) {
          inheritedModel = fusion.model;
          fusionDefault = true;
        }
      } catch {
        // An older CLI without Fusion, or an allow-list that excludes it: keep the parent's model.
      }
    }
    if (this.#hooks?.any('subagent-start', parent.record.scopeId)) {
      const hooked = await this.#fireHooks(parent.record, { trigger: 'subagent-start', subagent: { name, task: request.task }, text: request.task });
      if (hooked.deny) return { childId: '', ok: false, text: `Not started: an agentic hook refused this sub-agent. ${hookDenyText(hooked.deny)}` };
      if (hooked.context.length) request = { ...request, task: `${request.task}\n\n${hookNoteText(hooked.context)}` };
    }
    this.#spawning.set(parent.record.id, spawning + 1);
    const forwarded = this.#forwardAttachments(parent.record, request.task, parent.record.scopeId, request.notes);
    const child = await this.create({
      scope,
      title: request.name?.trim() ? `${name} · ${request.task.slice(0, 40)}` : request.task.slice(0, 60),
      kind: 'work',
      cwd: request.cwd ?? parent.record.cwd,
      presetId,
      skills: request.skills,
      ...(request.mcp ? { mcp: request.mcp } : {}),
      parentId: parent.record.id,
      // A foreground task call blocks this session's parent until the child settles: only the user can answer it.
      parentWaits: request.background !== true,
      depth,
      wait: true,
      prompt: forwarded.text,
      attachments: forwarded.attachments,
      backend,
      // A sub-agent runs in the parent's mode, approval policy and allowed tools; the task call may add a stricter preset.
      mode: parseSessionMode(parent.record.mode) ?? DEFAULT_SESSION_MODE,
      approvals: parent.record.approvals ?? null,
      allowedTools: [...parent.sessionAllowed],
      model: choices.model ?? inheritedModel ?? null,
      thinking: choices.thinking ?? (fusionDefault ? 'high' : parent.record.thinking ?? null),
      from: 'session',
      sender: this.#senderOf(parent.record),
    }).finally(() => {
      const left = (this.#spawning.get(parent.record.id) ?? 1) - 1;
      if (left > 0) this.#spawning.set(parent.record.id, left);
      else this.#spawning.delete(parent.record.id);
    });
    const quiet = request.quiet === true;
    if (request.worktree || request.branch) {
      child.record.worktree = request.worktree ?? child.record.worktree ?? null;
      child.record.branch = request.branch ?? child.record.branch ?? null;
      this.#save();
      this.#publishSummary(child.record);
    }
    if (!quiet) {
      parent.meta.subagents.push({
        childId: child.record.id,
        parentId: parent.record.id,
        name,
        task: request.task,
        presetId,
        state: 'running',
        startedAt: nowIso(),
        tokens: 0,
        toolCalls: 0,
      });
      this.#saveMeta(parent.record, parent.meta);
      this.#hub.publish({ type: 'subagent.start', sessionId: parent.record.id, childId: child.record.id, name, task: request.task });
      if (request.card !== false) {
        this.#timeline.append(parent.record.id, {
          kind: 'subagent',
          id: `sa_${child.record.id}`,
          at: nowIso(),
          childId: child.record.id,
          name,
          task: request.task,
          state: 'running',
        });
      }
      this.#publishSummary(parent.record);
    }
    request.onStart?.(child.record.id);
    const card = request.card !== false;

    if (request.background) {
      // The parent carries on; its card updates when the child settles, and the child's
      // turn end arrives as the parent's next message (the same report coordinators get).
      this.#reports.asked(child.record.id, parent.record.id);
      void (child.settled ?? Promise.resolve()).catch(() => undefined).then(() => this.#subagentEnded(parent, child.record, name, request.task, quiet, card));
      return { childId: child.record.id, ok: true, text: '' };
    }
    const onAbort = () => void this.abort(child.record.id);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      await child.settled;
    } catch {
      // failures are reported in the child's own timeline
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
    return this.#subagentEnded(parent, child.record, name, request.task, quiet, card);
  }

  #subagentEnded(parent: LiveSession, childRecord: SessionRecord, name: string, task: string, quiet = false, card = true): SubagentResult {
    const childLive = this.#live.get(childRecord.id);
    // Only a turn that ended on its own is a result: a stopped or failed one is reported as such,
    // and its last message (an intermediate one) is labelled, not passed off as the answer.
    const ok = childRecord.state === 'idle';
    const last = childLive?.lastText ?? '';
    // Only for a turn that ended on its own: what the sub-agent said about how its task went.
    const outcome = ok ? childLive?.outcome ?? null : null;
    if (childLive) childLive.outcome = null;
    const text = ok ? (outcome && outcome.status !== 'complete' ? `[${outcome.status}: ${outcome.reason}]\n${last}` : last)
      : childRecord.state === 'interrupted'
        ? `The sub-agent was stopped before it finished.${last ? ` Its last message was:\n${last}` : ''}`
        : `The sub-agent failed.${last ? ` Its last message was:\n${last}` : ''}`;
    // The parent is no longer blocked inside a task call: it can answer questions again.
    childRecord.parentWaits = null;
    this.#save();
    if (!quiet) {
      const subagent = parent.meta.subagents.find((item) => item.childId === childRecord.id);
      if (subagent) {
        subagent.state = ok ? 'done' : 'error';
        subagent.outcome = outcome?.status ?? null;
        subagent.reason = outcome?.reason;
        subagent.endedAt = nowIso();
        subagent.text = text;
        subagent.tokens = childRecord.tokens;
      }
      this.#saveMeta(parent.record, parent.meta);
      this.#hub.publish({ type: 'subagent.end', sessionId: parent.record.id, childId: childRecord.id, ok, outcome: outcome?.status ?? null, reason: outcome?.reason, text });
      if (card) this.#timeline.replace(parent.record.id, {
        kind: 'subagent',
        id: `sa_${childRecord.id}`,
        at: nowIso(),
        childId: childRecord.id,
        name,
        task: task,
        state: ok ? 'done' : 'error',
        outcome: outcome?.status ?? null,
        reason: outcome?.reason,
        text,
      });
      this.#publishSummary(parent.record);
    }
    this.#fireHooksLater(parent.record, { trigger: 'subagent-end', subagent: { name, task, result: text }, text });
    return {
      childId: childRecord.id, ok, text, outcome: outcome?.status ?? null, reason: outcome?.reason,
      ...(childRecord.costUsd != null ? { costUsd: childRecord.costUsd } : {}),
      tokensIn: childRecord.inputTokens ?? 0, tokensOut: childRecord.outputTokens ?? 0,
      stopped: childRecord.state === 'interrupted',
    };
  }

  // ---------- native orchestration runs (run_approach) ----------

  /**
   * Run a native orchestration pattern for `sessionId` (builder-verifier, council-of-models, specialist-reviewers, and
   * the worktree-backed best-of-n / parallel-lanes) and return the tool result text. The run is a persisted timeline
   * item (`approach-run`) updated live; its participants are quiet child sessions (no sub-agent cards), all abortable
   * by `stopApproachRun` or a session stop. Worktree-backed patterns refuse early unless the session folder is a clean
   * git repository and each attempt/lane child runs in its own worktree.
   */
  async runApproach(sessionId: string, raw: unknown, signal?: AbortSignal): Promise<string> {
    const record = this.#records.get(sessionId);
    if (!record) return 'Not started: session not found.';
    const available = this.#modelRefs(this.activeBackend());
    const prepared = prepareApproach(raw, available);
    if (!prepared.ok) return `Not started: ${prepared.error}`;
    const parent = this.#live.get(record.id);
    if (!parent) return 'Not started: the session is not open.';
    if (isWorktreePattern(prepared.params.pattern)) {
      const checked = await checkWorktreeBase(record.cwd);
      if (!checked.ok) return `Not started (${prepared.params.pattern}): ${checked.error}.`;
    }
    const now = nowIso();
    const runId = timelineItemId('ap');
    const worktreesRoot = path.join(paths.worktrees(), record.scopeId, 'approach', runId);
    const initial: ApproachRunTimelineItem = {
      kind: 'approach-run', id: runId, at: now, runId, pattern: prepared.params.pattern,
      ...(prepared.params.reason ? { reason: prepared.params.reason } : {}),
      state: 'running', participants: [], startedAt: now,
    };
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (signal?.aborted) controller.abort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    this.#approachRuns.set(runId, { sessionId: record.id, runId, controller });
    this.#timeline.append(record.id, initial);
    this.#hub.publish({ type: 'timeline.item', sessionId: record.id, item: initial });
    const latest = (): ApproachRunTimelineItem => (this.#timeline.list(record.id).find((item) => item.id === runId) as ApproachRunTimelineItem | undefined) ?? initial;
    const host: ApproachRunHost = {
      models: () => available,
      now: () => nowIso(),
      update: (item) => {
        this.#timeline.replace(record.id, item);
        this.#hub.publish({ type: 'timeline.item', sessionId: record.id, item });
      },
      workspace: () => ({ baseDir: record.cwd, worktreesRoot }),
      discard: async (childId) => {
        if (!childId) return;
        try {
          await this.remove(childId);
        } catch {
          // best effort: the run result already records the outcome
        }
      },
      spawn: async (request, runSignal) => {
        const result = await this.spawnSubagent(parent, {
          task: request.prompt,
          name: request.label,
          preset: request.preset,
          model: request.model,
          effort: request.effort,
          readOnly: request.readOnly === true,
          quiet: true,
          ...(request.cwd ? { cwd: request.cwd } : {}),
          ...(request.worktree ? { worktree: request.worktree } : {}),
          ...(request.branch ? { branch: request.branch } : {}),
        }, runSignal);
        return {
          ok: result.ok,
          text: result.text,
          ...(result.childId ? { childId: result.childId } : {}),
          costUsd: result.costUsd ?? 0,
          tokensIn: result.tokensIn ?? 0,
          tokensOut: result.tokensOut ?? 0,
          stopped: result.stopped === true,
          ...(result.ok ? {} : { error: result.childId ? result.text : `The participant failed to start: ${result.text}` }),
        };
      },
    };
    try {
      const outcome = await executeApproachRun(initial, prepared.params, host, controller.signal);
      return outcome.text;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const item = latest();
      const failed: ApproachRunTimelineItem = {
        ...item, state: 'failed', endedAt: nowIso(), error: message,
        participants: item.participants.map((participant) => (participant.state === 'running' ? { ...participant, state: 'failed', summary: message } : participant)),
      };
      this.#timeline.replace(record.id, failed);
      this.#hub.publish({ type: 'timeline.item', sessionId: record.id, item: failed });
      return `Approach run ${runId} (${prepared.params.pattern}) failed: ${message}`;
    } finally {
      this.#approachRuns.delete(runId);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /** Stop a running approach run: aborts its participant children; the run settles as stopped with partial results kept. */
  stopApproachRun(sessionId: string, runId: string): boolean {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    const run = this.#approachRuns.get(runId);
    if (!run || run.sessionId !== sessionId) return false;
    run.controller.abort();
    return true;
  }

  // ---------- parallel checks (run_checks, ADR-0090) ----------

  /** A feature (OpenSpec) that runs its sessions' checks its own way: its prompts, its report folder. */
  setCheckProvider(provider: CheckProvider | null): void {
    this.#checkProvider = provider;
  }

  /**
   * Run the picked checks for `sessionId`, each as a read-only sub-agent (at most three at a time), and fold their answers
   * into one combined report. The run is a persisted `check-run` timeline item updated live; its checks show in the
   * Sub-agents tab, and `stopCheckRun` or a session stop aborts them. Returns as soon as the run card is saved; the
   * separate MCP request signal never owns the checks' lifetime.
   */
  async runChecks(sessionId: string, raw: unknown, _signal?: AbortSignal): Promise<string> {
    const record = this.#records.get(sessionId);
    if (!record) return 'Not started: session not found.';
    if (record.parentId) return 'Not started: a sub-agent cannot start a checks run. Report back; the session that started you can run it.';
    const parent = this.#live.get(record.id);
    if (!parent) return 'Not started: the session is not open.';
    const input = parseRunChecksInput(raw);
    if (!input.checks.length) return `Not started: name the checks to run. Built-in: ${builtinCheckList()}.`;
    if ([...this.#checkRuns.values()].some((run) => run.sessionId === record.id)) {
      return 'Not started: a checks run of this session is still running. Wait for its result, or stop it on its card.';
    }
    // Held from here on, before anything is awaited: two calls in one turn must not both start a run.
    const runId = timelineItemId('ck');
    const controller = new AbortController();
    this.#checkRuns.set(runId, { sessionId: record.id, runId, controller });
    let started = false;
    try {
      const prepared = await this.#prepareCheckRun(record, input, runId);
      if (typeof prepared === 'string') return prepared;
      started = true;
      void this.#executeCheckRun(record, parent, runId, prepared, controller)
        .then(
          () => this.#checkRuns.delete(runId),
          (error: unknown) => {
            const message = messageOf(error);
            const item = this.#timeline.list(record.id).find((entry) => entry.id === runId) as CheckRunItem | undefined;
            if (item?.state === 'running') {
              const failed: CheckRunItem = {
                ...item, state: 'failed', endedAt: nowIso(), error: message,
                checks: item.checks.map((entry) => (entry.state === 'running' || entry.state === 'queued' ? { ...entry, state: 'failed' as const, summary: message } : entry)),
              };
              this.#timeline.replace(record.id, failed);
              this.#hub.publish({ type: 'timeline.item', sessionId: record.id, item: failed });
            }
            this.#checkRuns.delete(runId);
          },
        );
      const names = prepared.plan.checks.map((check) => check.name).join(', ');
      const unknown = prepared.plan.unknown.length ? ` Not run (unknown): ${prepared.plan.unknown.join(', ')}.` : '';
      return `Checks run ${runId} started for ${names} on ${prepared.plan.label}.${unknown} Use check_run_status with runId "${runId}" to follow progress and read the complete report when it finishes.`;
    } finally {
      if (!started) this.#checkRuns.delete(runId);
    }
  }

  /** Resolve the provider and persist the live card before `run_checks` returns its run id. */
  async #prepareCheckRun(
    record: SessionRecord,
    input: ReturnType<typeof parseRunChecksInput>,
    runId: string,
  ): Promise<{ plan: CheckRunPlan & { unknown: string[]; cwd?: string }; initial: CheckRunItem } | string> {
    let plan: (CheckRunPlan & { unknown: string[]; cwd?: string }) | null = null;
    try {
      const provided = this.#checkProvider ? await this.#checkProvider.prepare(this.summary(record), input) : null;
      if (provided && 'error' in provided) return `Not started: ${provided.error}`;
      plan = provided;
    } catch (error) {
      return `Not started: ${messageOf(error)}`;
    }
    if (!plan) {
      const { checks, unknown } = builtinCheckSpecs(input.checks, input);
      const label = input.target ?? (record.branch ? `branch ${record.branch}` : 'the working folder');
      const provenance = await gitProvenance(record.cwd);
      plan = {
        label, checks, unknown, provenance,
        save: async (report) => {
          const stamp = nowIso().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
          const published = this.publishArtifact(record.id, {
            title: `Checks: ${label}`,
            summary: `Combined report of ${checks.map((check) => check.name).join(', ')}.`,
            content: report,
            filename: `checks-${stamp}.md`,
          });
          if (!published.artifact) throw new Error(published.text);
          return { artifactId: published.artifact.id, title: published.artifact.title, where: `artifact "${published.artifact.title}" (howlness:artifact/${published.artifact.id})` };
        },
      };
    }
    if (!plan.checks.length) {
      return `Not started: ${plan.unknown.length ? `unknown check${plan.unknown.length === 1 ? '' : 's'} ${plan.unknown.join(', ')}. ` : ''}Built-in: ${builtinCheckList()}.`;
    }
    const now = nowIso();
    const initial: CheckRunItem = { kind: 'check-run', id: runId, at: now, runId, label: plan.label, state: 'running', checks: initialEntries(plan.checks), startedAt: now };
    this.#timeline.append(record.id, initial);
    this.#hub.publish({ type: 'timeline.item', sessionId: record.id, item: initial });
    return { plan, initial };
  }

  /** Runs independently of the MCP call; session Stop still reaches this run through its own controller. */
  async #executeCheckRun(
    record: SessionRecord,
    parent: LiveSession,
    runId: string,
    prepared: { plan: CheckRunPlan & { unknown: string[]; cwd?: string }; initial: CheckRunItem },
    controller: AbortController,
  ): Promise<void> {
    const { plan, initial } = prepared;
    const checkCwd = plan.cwd;
    const update = (item: CheckRunItem) => {
      this.#timeline.replace(record.id, item);
      this.#hub.publish({ type: 'timeline.item', sessionId: record.id, item });
    };
    try {
      await executeCheckRun(initial, plan, {
        now: () => nowIso(),
        update,
        wait: (ms, runSignal) => new Promise<void>((resolve) => {
          if (runSignal.aborted) return resolve();
          const timer = setTimeout(done, ms);
          function done() {
            clearTimeout(timer);
            runSignal.removeEventListener('abort', done);
            resolve();
          }
          runSignal.addEventListener('abort', done, { once: true });
        }),
        spawn: async (check, runSignal, onStart) => {
          const result = await this.spawnSubagent(parent, {
            task: check.prompt,
            name: `${check.name} check`,
            preset: check.preset ?? 'checker',
            ...(checkCwd ? { cwd: checkCwd } : {}),
            ...(check.model ? { model: check.model } : {}),
            ...(check.effort ? { effort: check.effort } : {}),
            ...(check.skills ? { skills: check.skills } : {}),
            ...(check.mcp ? { mcp: check.mcp } : {}),
            card: false,
            onStart,
          }, runSignal);
          return {
            ok: result.ok, text: result.text,
            ...(result.childId ? { childId: result.childId } : {}),
            ...(result.costUsd != null ? { costUsd: result.costUsd } : {}),
            stopped: result.stopped === true,
            busy: result.busy === true,
          };
        },
      }, controller.signal);
    } catch (error) {
      const message = messageOf(error);
      const item = (this.#timeline.list(record.id).find((entry) => entry.id === runId) as CheckRunItem | undefined) ?? initial;
      update({
        ...item, state: 'failed', endedAt: nowIso(), error: message,
        checks: item.checks.map((entry) => (entry.state === 'running' || entry.state === 'queued' ? { ...entry, state: 'failed' as const, summary: message } : entry)),
      });
    }
  }

  /** Stop a running checks run: its check sub-agents stop, and the run settles with what had come back. */
  stopCheckRun(sessionId: string, runId: string): boolean {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    const run = this.#checkRuns.get(runId);
    const item = this.#timeline.list(record.id).find((entry) => entry.kind === 'check-run' && entry.runId === runId);
    if (!run || run.sessionId !== sessionId || !item || item.kind !== 'check-run' || item.state !== 'running') return false;
    run.controller.abort();
    return true;
  }

  /**
   * The combined report of a finished checks run, for the hand-off to a persona session (ADR-0090): the Workspace
   * artifact it was published as, or the file it was written to (an OpenSpec change's review folder).
   */
  checkRunReport(sessionId: string, runId: string): { text: string; where: string } {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    const item = this.#timeline.list(record.id).find((entry) => entry.kind === 'check-run' && entry.runId === runId) as CheckRunItem | undefined;
    if (!item) throw fail('no checks run with that id', 404);
    if (item.reportText !== undefined) return { text: item.reportText, where: 'the saved checks run' };
    const report = item.report;
    if (report?.artifactId) {
      this.migrateArtifacts(record.scopeId);
      const read = this.#artifacts.read(record.scopeId, report.artifactId);
      if (read.missing || read.binary) throw fail('the report artifact is missing', 404);
      return { text: read.content, where: `artifact "${read.artifact.title}" (howlness:artifact/${read.artifact.id})` };
    }
    if (report?.path) {
      try {
        return { text: fs.readFileSync(report.path, 'utf8'), where: report.path };
      } catch {
        throw fail('the report file is missing', 404);
      }
    }
    throw fail('this checks run kept no report', 404);
  }

  /** Current run state, plus the full report once the run has settled. */
  checkRunStatus(sessionId: string, runId: string): string {
    const record = this.#records.get(sessionId);
    if (!record) throw fail('session not found', 404);
    const item = this.#timeline.list(record.id).find((entry) => entry.kind === 'check-run' && entry.runId === runId) as CheckRunItem | undefined;
    if (!item) throw fail('no checks run with that id', 404);
    const checks = item.checks.map((entry) => {
      const counts = entry.counts;
      const tally = counts ? ` (${counts.high} high, ${counts.medium} medium, ${counts.low} low)` : '';
      return `- ${entry.name}: ${entry.state}${tally}${entry.summary ? ` — ${entry.summary}` : ''}`;
    }).join('\n');
    const heading = `Checks run ${runId} is ${item.state} on ${item.label}.`;
    if (item.state === 'running') return `${heading}\n${checks}\nCall check_run_status again to see whether it has finished.`;
    let report: { text: string; where: string } | null = null;
    let reportError = '';
    try {
      report = this.checkRunReport(sessionId, runId);
    } catch (error) {
      reportError = messageOf(error);
    }
    if (report) return `${heading}\n${checks}\nCombined report (${report.where}):\n\n${report.text}`;
    return `${heading}\n${checks}\n${item.error ? `Run error: ${item.error}\n` : ''}The full combined report is unavailable: ${reportError || 'no report was saved'}.`;
  }

  // ---------- other sessions ----------

  async #digest(record: SessionRecord): Promise<string> {
    const scope = this.#scopes.get(record.scopeId);
    if (!scope) return '';
    const sessions = this.records()
      .filter((item) => item.scopeId === record.scopeId && item.id !== record.id && !item.parentId && !item.archivedAt)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
      .slice(0, 30);
    const lines = [`Scope: ${scope.kind === 'repo' ? `${scope.host}/${scope.repo}` : scope.path}`];
    for (const session of sessions) {
      const summary = this.summary(session);
      let state = summary.state;
      if (!this.#live.get(session.id)?.running && summary.state === 'running') state = 'idle';
      const limits = this.#limitsOf(session);
      lines.push(
        `- ${session.id} · ${JSON.stringify(sessionLabel(session))} · ${state} · ${session.branch ?? 'clone'} · ${session.presetId ?? 'default'}`
        + `${limits.length ? ` (${limits.join(', ')})` : ''}`
        + `${summary.costUsd ? ` · $${summary.costUsd.toFixed(2)}` : ''}`,
      );
    }
    try {
      const status = await repoStatus(record.cwd, { defaultBranch: null });
      lines.push(`Working folder: ${record.cwd}${status.branch ? ` on ${status.branch}` : ''}${status.changed ? `, ${status.changed} uncommitted` : ''}`);
    } catch {
      // not a git folder
    }
    // What the coordinator can hand work to: the agents and skills of this scope, with what each agent cannot do.
    const presets = listAgents(record.cwd, record.scopeId).filter((preset) => !preset.hidden).map((preset) => {
      const limits = presetLimits(preset);
      return `${preset.id} (${preset.name}${limits.length ? `: ${limits.join(', ')}` : ''})`;
    });
    if (presets.length) lines.push(`Presets: ${presets.join(', ')}`);
    const skills = listSkills(record.cwd, record.scopeId).map((skill) => skill.name);
    if (skills.length) lines.push(`Skills: ${skills.join(', ')}`);
    const denied = this.#settings.get().approvalPolicy.denyPatterns;
    if (denied.length) lines.push(`Sessions refuse commands matching (in Auto, a git one can run when the user asked for exactly that): ${denied.map((pattern) => JSON.stringify(pattern)).join(', ')}`);
    return lines.join('\n');
  }

  /**
   * `pin_skill`: keep a skill's instructions word for word across compactions and fresh contexts of this session (or stop
   * doing so). Pinning also returns the instructions, so the agent need not read the file first.
   */
  #pinSkill(record: SessionRecord, rawName: string, persistent: boolean): string {
    const name = String(rawName ?? '').trim();
    const available = allSkills(record.cwd, record.scopeId);
    const skill = available.find((entry) => entry.name === name);
    if (!skill) {
      const names = available.filter((entry) => !entry.disabled).map((entry) => entry.name);
      throw new Error(`There is no skill named "${name}" here.${names.length ? ` Skills available: ${names.join(', ')}.` : ' No skills are available.'}`);
    }
    if (skill.disabled) throw new Error(`The skill "${name}" is switched off in Settings, so it cannot be pinned.`);
    const pinned = new Set(record.pinnedSkills ?? []);
    const unpinned = new Set(record.unpinnedSkills ?? []);
    if (!persistent) {
      pinned.delete(name);
      // Configure marks it persistent: say that this session opted out, or reading it again would bring it back.
      if (skill.persistent) unpinned.add(name);
      record.pinnedSkills = pinned.size ? [...pinned] : undefined;
      record.unpinnedSkills = unpinned.size ? [...unpinned] : undefined;
      this.#save();
      return `"${name}" is no longer persistent for this session: it is not repeated after a compaction any more.`;
    }
    if (record.skills.includes(name)) return `"${name}" is already picked for this session: its instructions are kept word for word already, so there is nothing to pin.`;
    pinned.add(name);
    unpinned.delete(name);
    record.pinnedSkills = [...pinned];
    record.unpinnedSkills = unpinned.size ? [...unpinned] : undefined;
    if (this.#logSkills(record, [name], 'read', skill.path)) this.#publishSummary(record);
    this.#save();
    const body = forceSkillPrompt(record.cwd, [name], record.scopeId);
    return `"${name}" is persistent for this session: its instructions are repeated word for word in the first prompt after any compaction or context refresh, so they are never lost. `
      + `Its instructions follow.\n\n${body}`;
  }

  /**
   * The buttons under the agent's reply (suggest_next_steps, and the card of request_capability). A later
   * suggest_next_steps call in the same turn replaces the block already written, same id and position, so a revised
   * list is the only one the user sees. A turn started by an internal message (howlness's own nudge, hidden from the
   * thread) revises the block of the prompt it follows the same way: the last call wins for the prompt, not just for
   * one turn. A new message from outside starts a new prompt, so its block is appended fresh. The capability card is
   * kept apart (`replaceInTurn` false): it is a control the user must click, not a list the model can revise.
   */
  #showNextSteps(sessionId: string, steps: NextStep[], replaceInTurn = true): void {
    const work = this.#live.get(sessionId)?.turnWork;
    if (work) work.offeredNextSteps = true;
    const replaceId = replaceInTurn
      ? work?.nextStepsItemId ?? (work?.internal ? this.#promptNextStepsId(sessionId) : undefined)
      : undefined;
    const id = replaceId ?? timelineItemId('n');
    const item: TimelineItem = { kind: 'next', id, at: nowIso(), steps };
    if (replaceId) this.#timeline.replace(sessionId, item);
    else this.#timeline.append(sessionId, item);
    if (replaceInTurn && work) work.nextStepsItemId = id;
    this.#hub.publish({ type: 'next_steps', sessionId, steps, itemId: id });
  }

  /**
   * The next-steps block of the prompt the session is on: the last `next` item written since the last message that
   * was not internal. A capability card is not a block the model proposes (the user must click it), so it is skipped:
   * an internal turn's steps never overwrite a card the user still has to answer.
   */
  #promptNextStepsId(sessionId: string): string | undefined {
    const items = this.#timeline.list(sessionId);
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index]!;
      if (item.kind === 'user' && item.from !== 'internal') return undefined;
      if (item.kind === 'next' && !isCapabilityCard(item.steps)) return item.id;
    }
    return undefined;
  }

  #toolHost(record: SessionRecord): import('./pi/tools.js').ToolHost {
    const getLive = (): LiveSession => {
      const live = this.#live.get(record.id);
      if (!live) throw new Error('session not open');
      return live;
    };
    const scope = () => this.#scopes.get(record.scopeId);
    // The Workspace Master hears every session it messages, a Change Master included. A Change Master
    // handing work to the Workspace Master does not wait for it: that could be a loop.
    const sendTo = async (sessionId: string, text: string, notifyMe: boolean, notes?: string[]): Promise<MessageDelivery> => {
      const refused = messageRefusal(record, this.#coordinated(sessionId));
      if (refused) throw new Error(refused);
      const target = this.#records.get(sessionId)!;
      const subscribe = (notifyMe || record.kind === 'workspace-master')
        && !(leadRole(record) === 'change master' && leadRole(target) === 'workspace-master');
      const forwarded = this.#forwardAttachments(record, text, target.scopeId, notes);
      const delivery = await this.#receiveSessionMessage(sessionId, forwarded.text, messageOriginOf(record),
        this.#senderOf(record), { notifySessionId: subscribe ? record.id : undefined, ...(forwarded.attachments.length ? { attachments: forwarded.attachments } : {}) });
      if (subscribe) this.#watchFailures(record, sessionId, notifyMe);
      target.messagedBy = record.id;
      target.messagedAt = nowIso();
      this.#save();
      this.#publishSummary(target);
      this.#refreshContacts();
      // Handing work to another session is the clearest sign this turn did work a plan should describe.
      this.#markWork(record.id, 'messaged');
      return delivery;
    };
    return {
      ...(record.costReview ? { readCosts: (input) => this.#readCosts(record.costReview!, input) } : {}),
      ...this.#contributedTools(record),
      askParent: (() => {
        const parentId = record.parentId ?? record.launchedBy;
        const parent = parentId && parentId !== record.id ? this.#records.get(parentId) : null;
        return parent ? { id: parent.id, title: sessionLabel(parent) } : null;
      })(),
      answerQuestion: (input: { sessionId: string; answer: string }) => this.answerQuestion(record.id, input),
      askUser: (input, signal) => {
        const live = getLive();
        return new Promise<AskUserReply>((resolve) => {
          const onAbort = () => resolve({ text: 'The user stopped the turn.', images: [] });
          signal?.addEventListener('abort', onAbort, { once: true });
          void this.askUser(live, input).then((reply) => {
            signal?.removeEventListener('abort', onAbort);
            resolve(reply);
          });
        });
      },
      askSecret: (input, signal) => this.askSecret(getLive(), input, { signal }),
      openspecContext: () => ({ enabled: !!record.openspec || !!scope()?.openspec, change: record.openspec?.change ?? null }),
      sessionExists: (id: string) => this.#records.get(id)?.scopeId === record.scopeId,
      capabilities: {
        canRequest: !this.#headless && askCardsAllowed(record.mode),
        list: async (kind) => capabilityDetail(await this.#capabilitySnapshot(record), kind, !this.#headless && askCardsAllowed(record.mode)),
        request: async (input) => {
          if (this.#headless || !askCardsAllowed(record.mode)) return 'Not requested: this session has no capability cards. Say in your reply which setting is needed and why.';
          const result = capabilityRequest(input, await this.#capabilitySnapshot(record));
          if (!result.ok) return `Not requested: ${result.error}`;
          this.#showNextSteps(record.id, [result.step], false);
          return `The user was shown a card: "${result.step.label}". Nothing has changed yet. When they click you get a message saying what happened${result.live ? ' (it then applies to this session at once)' : ' (it then applies to new sessions, not this one)'}; if they do not, carry on without it and say what you could not do.`;
        },
      },
      // Only a sub-agent reports an outcome: its spawner's card shows it.
      ...(record.parentId ? { reportOutcome: (input: { status: SubagentOutcome; reason: string }) => {
        const live = this.#live.get(record.id);
        if (live) live.outcome = input;
      } } : {}),
      suggestNextSteps: (steps: NextStep[]) => {
        const live = this.#live.get(record.id);
        let replyOwed = false;
        let replyStands = false;
        if (live?.running) {
          const owes = !live.nextStepsRetried && this.#mustAnswer(live);
          // A finished answer written since the last real tool call (lookups and bookkeeping do not count) is kept: the
          // result says so, and the quiet final that follows leaves it as the turn's reply.
          replyStands = owes && !!live.lastReply && isCompleteAnswer(live.lastReply.text);
          replyOwed = owes && !replyStands;
          if (replyStands) live.standingReplyId = live.lastReply?.id;
          // Other text written before the first check is narration, not the answer: some models then read the tool result as
          // "already answered" and finish on NO_REPLY. A quiet final after this point must still ask for the answer.
          else if (!live.nextStepsChecked && !live.nextStepsRetried) live.answerPublished = false;
          live.nextStepsChecked = true;
        }
        if (steps.length) this.#showNextSteps(record.id, steps);
        return { replyOwed, replyStands };
      },
      linkSessions: (sessionIds: string[], note?: string) => {
        this.#timeline.append(record.id, {
          kind: 'links',
          id: timelineItemId('l'),
          at: nowIso(),
          sessionIds,
          note,
        });
        this.#hub.publish({ type: 'links', sessionId: record.id, sessionIds, note });
      },
      setEmoji: leadRole(record) ? undefined : (emoji: string) => {
        this.setEmoji(record.id, emoji);
      },
      pinSkill: (name: string, persistent: boolean) => this.#pinSkill(record, name, persistent),
      spawnSubagent: (request, signal) => this.spawnSubagent(getLive(), request, signal),
      runApproach: (input, signal) => this.runApproach(record.id, input, signal),
      // A sub-agent or a hook run reports to its starter; the run is the starter's to make.
      runChecks: record.parentId || record.hookRun ? undefined : (input, signal) => this.runChecks(record.id, input, signal),
      checkRunStatus: record.parentId || record.hookRun ? undefined : (runId) => this.checkRunStatus(record.id, runId),
      // Not for sessions nobody follows: a sub-agent or a hook run ends with its turn, and a shared session has no side
      // panel to stop a command from.
      background: record.parentId || record.hookRun || this.#headless ? undefined : this.#backgroundTools(record),
      notes: {
        read: async () => notesForSession(record.scopeId, scope()?.label || 'this repo/folder'),
      },
      artifacts: this.artifactTools(record.id),
      plan: {
        setGoal: (input) => {
          this.#markDirectPlan(record.id);
          const result = this.setGoal(record.id, input);
          return { plan: result.plan, text: `${result.text}\n\n${describePlan(result.plan)}` };
        },
        writeTodos: (input, notes) => {
          this.#markDirectPlan(record.id);
          const result = this.writeTodos(record.id, input, notes);
          return { plan: result.plan, text: `${result.text}\n\n${planResult(result.plan)}` };
        },
        tickTodo: (input) => {
          this.#markDirectPlan(record.id);
          const result = this.tickTodo(record.id, input);
          return { plan: result.plan, text: planResult(result.plan) };
        },
      },
      // Every session may coordinate the others: start, message, rename and
      // archive sessions of its own scope. The Workspace Master preset differs only
      // in its prompt, which tells it to delegate instead of doing the work.
      sessions: {
        startSession: async ({ prompt, title, emoji, worktree, preset, skills, model, effort, mode, backend, notifyMe, repo, notes }) => {
          const target = repo?.trim() ? this.#workspaceRepo(record, repo.trim()) : scope();
          if (!target) throw new Error('the scope of this session is gone');
          // A session another agent starts always runs on the backend the user has active, never another one it names.
          const wantedBackend = this.activeBackend();
          if (backend?.trim()) {
            const asked = parseBackend(backend.trim());
            if (!asked) throw new Error(`unknown backend "${backend}"; the active backend is ${BACKEND_NAMES[wantedBackend]}`);
            if (asked !== wantedBackend) throw new Error(`sessions can only start on the active backend (${BACKEND_NAMES[wantedBackend]}); the user switches backend in the app`);
          }
          if (isPiBackend(wantedBackend) && COPILOT_ONLY) throw new Error(PI_UNAVAILABLE);
          const choices = this.validChoices({ model, effort, mode }, wantedBackend);
          const unknownSkills = (skills ?? []).filter((name) => !listSkills(record.cwd, record.scopeId).some((skill) => skill.name === name));
          if (unknownSkills.length) {
            throw new Error(`unknown skill${unknownSkills.length === 1 ? '' : 's'} ${unknownSkills.join(', ')}; available skills: ${listSkills(record.cwd, record.scopeId).map((skill) => skill.name).join(', ') || 'none'}`);
          }
          const wanted = preset?.trim();
          if (wanted) {
            const known = listAgents(record.cwd, record.scopeId).find((item) => item.id === wanted && !item.hidden);
            if (!known) {
              const available = listAgents(record.cwd, record.scopeId).filter((item) => !item.hidden).map((item) => item.id).join(', ');
              throw new Error(`unknown preset "${wanted}"; available presets: ${available}`);
            }
          }
          const forwarded = this.#forwardAttachments(record, prompt, target.id, notes);
          // A Change Master's own tasks belong to its change but are no stage: they carry `stage: null` and show under it.
          // They may work in another repo of the same multi-repo workspace (the session keeps that repo's scope, worktree
          // and git rules); a repo outside the workspace never gets the tag.
          const changeGroup = leadRole(record) === 'change master' && record.openspec ? workspaceOf(this.#scopes, record.scopeId) : null;
          const sameWorkspace = target.id === record.scopeId || (!!changeGroup && workspaceOf(this.#scopes, target.id)?.id === changeGroup.id);
          const changeTag = leadRole(record) === 'change master' && record.openspec && sameWorkspace
            ? { change: record.openspec.change, stage: null } : undefined;
          const created = await this.create({
            scope: target,
            title: title || prompt.slice(0, 60),
            kind: 'work',
            prompt: forwarded.text,
            attachments: forwarded.attachments,
            worktree: worktree === true,
            presetId: wanted || undefined,
            skills,
            launchedBy: record.id,
            ...(changeTag ? { openspec: changeTag } : {}),
            backend: wantedBackend,
            model: choices.model,
            thinking: choices.thinking,
            mode: choices.mode,
            from: messageOriginOf(record),
            sender: this.#senderOf(record),
          });
          if (emoji && firstEmoji(emoji)) this.setEmoji(created.record.id, emoji);
          // Workspace Masters hear every turn of what they launched; others ask for the first one.
          if (notifyMe && record.kind !== 'workspace-master') this.#reports.asked(created.record.id, record.id);
          if (notifyMe) this.#watchFailures(record, created.record.id, true);
          this.#markWork(record.id, 'started');
          return created.record.id;
        },
        messageSession: ({ sessionId, text, notifyMe, notes }) => sendTo(sessionId, text, notifyMe === true, notes),
        stopSession: async ({ sessionId }) => {
          const refused = stopRefusal(this.#coordinated(record.id) ?? record, this.#coordinated(sessionId));
          if (refused) throw new Error(refused);
          const target = this.#records.get(sessionId)!;
          const title = sessionLabel(target);
          await this.abort(sessionId);
          return { id: target.id, title };
        },
        workspaceMasterId: leadRole(record) === 'change master'
          ? async () => {
            const target = scope();
            if (!target) throw new Error('the scope of this session is gone');
            return (await this.ensureWorkspaceMaster(target)).session.id;
          }
          : undefined,
        renameSession: async ({ sessionId, title }) => {
          // No session id names this session itself: a name that no longer fits the work is the caller's own to fix.
          const target = sessionId || record.id;
          const refused = renameRefusal(this.#coordinated(record.id) ?? record, this.#coordinated(target));
          if (refused) throw new Error(refused);
          await this.rename(target, title);
        },
        archiveSessions: async ({ sessionIds }) => {
          const outcome: ArchiveOutcome = { archived: [], refused: [] };
          for (const id of sessionIds) {
            const reason = archiveRefusal(this.#coordinated(record.id) ?? record, this.#coordinated(id));
            if (reason) {
              outcome.refused.push({ id, reason });
              continue;
            }
            await this.archive(id, true, { why: 'agent' });
            outcome.archived.push(id);
          }
          return outcome;
        },
        coordinator: record.kind === 'workspace-master',
        claim: (action, count) => (UNLIMITED_IN_WORKSPACE.has(action) && workspaceOf(this.#scopes, record.scopeId)
          ? null
          : this.#limits.claim(record.id, action, { count, oneStartPerTurn: record.kind === 'workspace-master' })),
        release: (action, count) => this.#limits.release(record.id, action, count),
        sessionRoster: (input) => {
          const workspace = workspaceOf(this.#scopes, record.scopeId);
          const home = new Set([record.scopeId, ...(workspace ? [workspace.id, ...(workspace.members ?? [])] : [])]);
          return this.records()
            .filter((item) => item.id !== record.id && !item.archivedAt && !item.parentId
              && (input?.allScopes || home.has(item.scopeId)))
            .map((item) => {
              const coordinated = this.#coordinated(item.id);
              const state = coordinated?.waitingOn
                ? (coordinated.waitingOnSession ? `waiting for ${oneLine(coordinated.waitingOnSession.title, 60)}` : 'waiting for the user')
                : coordinated?.running ? 'running' : item.state;
              const other = item.scopeId !== record.scopeId ? this.#scopes.get(item.scopeId)?.label ?? item.scopeId : undefined;
              return { id: item.id, title: sessionLabel(item), state, branch: item.branch, model: item.model ?? null, scope: other, preset: item.presetId ?? 'default', limits: this.#limitsOf(item) };
            });
        },
        sessionCatalog: () => this.#catalog(record),
        readSession: ({ sessionId, part, limit, before, item }) => this.#readSession(sessionId, part, { limit, before, item }),
        readSessionArtifact: ({ sessionId, artifactId, offset, maxChars }) => this.#readSessionArtifact(sessionId, artifactId, offset ?? 0, maxChars ?? 20_000),
        waitForSession: (input, signal) => this.#waitForSession(record, input, signal),
        watchSession: ({ sessionId }) => {
          const target = this.#records.get(sessionId);
          if (!target) throw new Error('there is no session with this id');
          if (target.id === record.id) throw new Error('that is this session');
          if (target.archivedAt) throw new Error('that session is archived');
          this.#reports.asked(target.id, record.id);
          this.#watchFailures(record, target.id, true);
          const running = this.#live.get(target.id)?.running;
          return `Watching "${sessionLabel(target)}" (${target.id}): when it ${running ? 'ends the turn it is working on' : 'ends its next turn'}, its last message `
            + 'arrives as your next message (after you end your turn).'
            + (leadRole(record) ? ' You also hear whenever it fails or is interrupted, until you call unwatch_session.' : '');
        },
        ...(leadRole(record)
          ? {
            unwatchSession: ({ sessionId }: { sessionId: string }) => {
              const target = this.#records.get(sessionId);
              if (!target) throw new Error('there is no session with this id');
              target.watchedBy = (target.watchedBy ?? []).filter((id) => id !== record.id);
              target.watchedAsked = (target.watchedAsked ?? []).filter((id) => id !== record.id);
              this.#reports.unask(target.id, record.id);
              this.#save();
              return `Stopped watching "${sessionLabel(target)}" (${target.id}).`;
            },
            retrySession: ({ sessionId }: { sessionId: string }) => this.#recover(record, sessionId, 'retry'),
            resumeSession: ({ sessionId }: { sessionId: string }) => this.#recover(record, sessionId, 'resume'),
          }
          : {}),
        configureSession: async ({ sessionId, model, effort, mode, approvals, skills }) => {
          const refused = configureRefusal(record, this.#coordinated(sessionId));
          if (refused) throw new Error(refused);
          const target = this.#records.get(sessionId)!;
          const choices = this.validChoices({ model, effort, mode }, target.backend ?? 'openrouter');
          if (approvals && !APPROVAL_MODES.has(approvals as ApprovalMode)) throw new Error(`unknown approval mode "${approvals}"; approvals: ask, safe, auto, all`);
          if (approvals && loosensApprovals(this.#policyFor(target).mode, approvals as ApprovalMode)) {
            throw new Error(`only the user can let a session run more tools without asking: it runs with approvals ${this.#policyFor(target).mode}, `
              + `and an agent may only make that stricter (${approvals} is looser). Ask the user to change it in that session's perm picker`);
          }
          if (skills) {
            const known = listSkills(target.cwd, target.scopeId).map((skill) => skill.name);
            const unknown = skills.filter((name) => !known.includes(name));
            if (unknown.length) throw new Error(`unknown skill ${unknown.join(', ')}; available skills: ${known.join(', ') || 'none'}`);
          }
          const running = this.#live.get(sessionId)?.running ?? false;
          const summary = await this.configure(sessionId, {
            model: choices.model,
            thinking: choices.thinking,
            mode: choices.mode,
            approvals: approvals as ApprovalMode | undefined,
            skills,
            modelTiming: running ? 'defer' : 'now',
          });
          const changed = [
            choices.model ? `model ${choices.model}${running ? ' (from its next turn; it is working now)' : ''}` : '',
            choices.thinking ? `effort ${summary.thinking}` : '',
            choices.mode ? `mode ${summary.mode}` : '',
            approvals ? `approvals ${approvals}` : '',
            skills ? `skills ${skills.join(', ') || 'none'}` : '',
          ].filter(Boolean).join(', ');
          return `Changed "${sessionLabel(target)}" (${target.id}): ${changed}.`;
        },
      },
    };
  }

  /** The structured sender of a message another session wrote (or an app report is about). */
  #senderOf(record: SessionRecord): MessageSender {
    return { sessionId: record.id, title: sessionLabel(record), emoji: record.emoji ?? null, kind: record.kind };
  }

  /** The models a session can be started or configured with, by backend: `provider/id` (PI) and `copilot/id`. */
  #modelRefs(backend: BackendId | 'all'): string[] {
    const settings = this.#settings.get();
    const providers = backend === 'all' ? PI_BACKENDS : isPiBackend(backend) ? [backend] : [];
    const pi = [...new Set(providers.flatMap((provider) => allowedCatalog(settings, provider, piModelsFor(this.#models.cached(), provider, this.#models.fake))
      .map((model) => `${model.provider}/${model.id}`)))];
    const copilot = backend === 'all' || backend === 'copilot'
      ? allowedCatalog(settings, 'copilot', this.#copilot.cachedModels()).map((model) => `copilot/${model.id}`)
      : [];
    return [...pi.slice(0, 60), ...copilot.slice(0, 60)];
  }

  #catalog(record: SessionRecord): SessionCatalog {
    const active = this.activeBackend();
    const backends: string[] = [active];
    const models = this.#modelRefs(active);
    return {
      presets: listAgents(record.cwd, record.scopeId)
        .filter((item) => !item.hidden)
        .map((item) => ({ id: item.id, name: item.name, description: item.description, limits: presetLimits(item) })),
      skills: listSkills(record.cwd, record.scopeId).map((skill) => ({ name: skill.name, description: skill.description })),
      models,
      efforts: [...THINKING].filter((level) => level !== 'standard' || models.includes('copilot/fusion')),
      modes: [...SESSION_MODES],
      backends,
      approvals: [...APPROVAL_MODES],
    };
  }

  /**
   * The model, effort and mode a tool asked for, checked against what the
   * backend offers; throws with the valid values so the agent can correct itself.
   */
  validChoices(
    input: { model?: string; effort?: string; mode?: string },
    backend: BackendId,
  ): { model?: string; thinking?: string; mode?: SessionMode } {
    const out: { model?: string; thinking?: string; mode?: SessionMode } = {};
    const model = input.model?.trim();
    if (model) {
      if (backend === 'copilot') {
        const found = this.#copilot.findModel(model);
        if (!found) throw new Error(`unknown Copilot model "${model}"; models: ${this.#modelRefs('copilot').join(', ') || 'none (is Copilot signed in?)'}`);
        out.model = `copilot/${found.id}`;
      } else {
        const found = this.#models.find(model) as { provider?: string } | null;
        if (model.startsWith('copilot/') || !found || (!this.#models.fake && found.provider !== backend)) {
          throw new Error(`unknown model "${model}" for ${BACKEND_LABELS[backend]}; models: ${this.#modelRefs(backend).join(', ') || 'none'}`);
        }
        out.model = model;
      }
      if (!allowsModel(this.#settings.get(), backend, out.model)) {
        throw new Error(`"${out.model}" is not one of the models allowed for ${BACKEND_NAMES[backend]} (Settings > Models); allowed: ${this.#modelRefs(backend).join(', ') || 'none'}`);
      }
    }
    const effort = input.effort?.trim();
    if (effort) {
      if (!THINKING.has(effort)) throw new Error(`unknown effort "${effort}"; efforts: ${[...THINKING].join(', ')}`);
      out.thinking = effort;
    }
    const mode = input.mode?.trim();
    if (mode) {
      const parsed = parseSessionMode(mode);
      if (!parsed) throw new Error(`unknown mode "${mode}"; modes: ${SESSION_MODES.join(', ')}`);
      out.mode = parsed;
    }
    return out;
  }

  /** read_session: what another session holds, in any scope. */
  async #readSession(sessionId: string, part: SessionPart, options: { limit?: number; before?: number; item?: string }): Promise<string> {
    const record = this.#records.get(sessionId);
    if (!record) throw new Error('there is no session with this id');
    const { meta } = this.#metaOf(sessionId);
    const scope = this.#scopes.get(record.scopeId);
    const scopeLabel = scope?.label || record.scopeId;
    switch (part) {
      case 'transcript':
        return transcriptText(this.#timeline.list(sessionId), { limit: options.limit ?? 30, before: options.before });
      case 'item':
        return itemText(this.#timeline.list(sessionId), options.item ?? '', options.before);
      case 'plan':
        return [describePlan(meta.plan), workingNotes(meta.plan)].filter(Boolean).join('\n');
      case 'diagnostics':
        return diagnosticsText(this.#timeline.list(sessionId), {
          file: this.#timeline.file(sessionId),
          state: this.#coordinated(sessionId)?.running ? 'running' : record.state,
          now: Date.now(),
          turns: turnsText(meta.turns, this.#live.get(sessionId)?.turn?.snapshot() ?? null, loopLag.summary()),
        });
      case 'artifacts':
        return this.#artifactList(sessionId);
      case 'notes':
        return notesForSession(record.scopeId, scopeLabel);
      default: {
        const coordinated = this.#coordinated(sessionId);
        const state = coordinated?.waitingOn
          ? `waiting for ${this.#waitingFor(coordinated)} (${oneLine(coordinated.waitingOn, 200)})`
          : coordinated?.running ? 'running' : record.state;
        const last = lastAssistantText(this.#timeline.list(sessionId));
        const lines = [
          `Session "${sessionLabel(record)}" (${record.id})`,
          `Scope: ${scopeLabel} · folder ${record.cwd}${record.branch ? ` · branch ${record.branch}` : ''}`,
          `Kind: ${record.kind} · state: ${state}${record.archivedAt ? ' · archived' : ''}`,
          `Backend: ${record.backend ?? 'openrouter'} · model ${record.model ?? 'default'} · effort ${record.thinking} · mode ${parseSessionMode(record.mode) ?? DEFAULT_SESSION_MODE} · preset ${record.presetId ?? 'default'}`,
          record.skills?.length ? `Skills: ${record.skills.join(', ')}` : '',
          record.parentId ? `Sub-agent of ${record.parentId}` : record.launchedBy ? `Started by ${record.launchedBy}` : '',
          meta.queue.length ? `Queued messages: ${meta.queue.length}` : '',
          '',
          describePlan(meta.plan),
          '',
          this.#artifactList(sessionId),
          '',
          last ? `Last message:\n${last.length > 4000 ? `${last.slice(0, 4000)}… (cut; read part=transcript for more)` : last}` : 'It has written no message yet.',
        ];
        return lines.filter((line, index, all) => line !== '' || (index > 0 && all[index - 1] !== '')).join('\n').trim();
      }
    }
  }

  #artifactList(sessionId: string): string {
    const artifacts = this.artifactsOf(sessionId);
    if (!artifacts.length) return 'Artifacts: none.';
    return ['Artifacts it published (read one with read_session_artifacts):', ...artifacts.map((item) => `- ${artifactLine(item)}`)].join('\n');
  }

  /** Every artifact of a repo/folder, for an agent: who made it, who changed it last. */
  artifactListText(scopeId: string): string {
    this.migrateArtifacts(scopeId);
    const { artifacts } = this.#artifacts.list(scopeId);
    if (!artifacts.length) return 'This repo/folder has no artifacts yet.';
    return [`Artifacts of this repo/folder (${artifacts.length}, newest first):`, ...artifacts.map((item) => `- ${artifactLine(item)}`)].join('\n');
  }

  /** One artifact for an agent: its text from `offset` (text kinds), or what it is and where the user sees it. */
  artifactText(scopeId: string, artifactId: string, offset = 0, maxChars = 20_000): string {
    this.migrateArtifacts(scopeId);
    const read = this.#artifacts.read(scopeId, artifactId);
    const { artifact } = read;
    const head = `# ${artifact.title} (id ${artifact.id}, ${artifact.kind}, ${artifact.filename}, etag ${artifact.etag})\n`
      + `Last changed by ${describeEditor(artifact.lastEditor)}${artifact.lastEditor.by === 'user' ? ' (the user edited it: respect their changes)' : ''}.\n`;
    if (read.missing) return `${head}\nIts file is missing from the app data folder.`;
    if (!isTextKind(artifact.kind) || read.binary) {
      return `${head}\nIt is ${artifact.kind === 'image' ? 'an image' : 'a binary file'} (${artifact.size} bytes); the user sees it in the Workspace artifacts tab. It cannot be read as text here.`;
    }
    const slice = read.content.slice(offset, offset + maxChars);
    const end = offset + slice.length;
    const more = end < read.content.length
      ? `\n\n(characters ${offset}–${end} of ${read.content.length}; pass offset=${end} to read on)`
      : read.truncated ? '\n\n(the file is longer than the read limit; the rest cannot be read here)' : '';
    return `${head}\n${slice}${more}`;
  }

  /** read_session_artifacts: the session's list, or one artifact of its repo from `offset`. */
  #readSessionArtifact(sessionId: string, artifactId: string | undefined, offset: number, maxChars: number): string {
    const record = this.#records.get(sessionId);
    if (!record) throw new Error('there is no session with this id');
    if (!artifactId) return this.#artifactList(sessionId);
    try {
      return this.artifactText(record.scopeId, artifactId, offset, maxChars);
    } catch (error) {
      throw new Error(`${error instanceof Error ? error.message : String(error)} ${this.#artifactList(sessionId)}`);
    }
  }

  /**
   * wait_for_session: resolves when `target` meets the condition, stops to wait
   * for the user, is archived, or the timeout or the waiter's abort comes first.
   */
  async #waitForSession(
    waiter: SessionRecord,
    input: { sessionId: string; until: WaitCondition; text?: string; timeoutSeconds: number; reason?: string },
    signal?: AbortSignal,
  ): Promise<string> {
    const target = this.#records.get(input.sessionId);
    if (!target) throw new Error('there is no session with this id');
    const refused = this.#waits.refusal(waiter.id, target.id);
    if (refused) throw new Error(refused);
    const since = this.#timeline.list(target.id).length;
    const startedAt = Date.now();
    const seconds = () => (Date.now() - startedAt) / 1000;
    const idle = () => {
      const live = this.#live.get(target.id);
      const meta = live?.meta ?? this.#meta(target);
      return !live?.running && !live?.starting && !meta.queue.length && meta.inbox.every((item) => item.quiet);
    };
    const report = (outcome: string, end: WaitEnd = 'met') => {
      const items = this.#timeline.list(target.id);
      const coordinated = this.#coordinated(target.id);
      const state = coordinated?.waitingOn ? `waiting for ${this.#waitingFor(coordinated)}` : coordinated?.running ? 'running' : target.state;
      const last = lastAssistantText(items.slice(since)) || lastAssistantText(items);
      const text = last ? (last.length > 2500 ? `${last.slice(0, 2500)}…` : last) : '(no message yet)';
      return waitReport({ title: sessionLabel(target), id: target.id, outcome, state, last: text, seconds: seconds(), end });
    };
    if (input.until === 'idle' && idle()) return report('is idle');
    if (target.archivedAt) return report('is archived, so it will not work again');
    const wanted = (input.text ?? '').toLowerCase();
    const held: SessionWait = {
      sessionId: target.id,
      title: sessionLabel(target),
      until: input.until,
      ...(input.reason ? { reason: oneLine(input.reason, 200) } : {}),
      since: new Date(startedAt).toISOString(),
    };
    this.#waits.add(waiter.id, target.id);
    this.#waiting.set(waiter.id, held);
    this.#refreshContacts();
    this.#publishSummary(waiter);
    try {
      return await new Promise<string>((resolve) => {
        let turnEnded: string | null = null;
        let done = false;
        const unsubscribe = this.#hub.subscribe((event) => {
          if (event.type === 'run.end' && event.sessionId === target.id) turnEnded = event.reason;
        });
        const finish = (text: string) => {
          if (done) return;
          done = true;
          clearInterval(timer);
          clearTimeout(timeout);
          unsubscribe();
          signal?.removeEventListener('abort', onAbort);
          resolve(text);
        };
        const check = () => {
          if (target.archivedAt) return finish(report('was archived'));
          const coordinated = this.#coordinated(target.id);
          const waitingOn = coordinated?.waitingOn;
          if (waitingOn) {
            return finish(report(`stopped to wait for an answer from ${this.#waitingFor(coordinated)} (${oneLine(waitingOn, 200)}); only `
              + `${coordinated?.waitingOnSession ? 'that session' : 'the user'} can answer it`));
          }
          if (input.until === 'turn_end' && turnEnded) {
            return finish(report(turnEnded === 'done' ? 'ended its turn' : turnEnded === 'aborted' ? 'was stopped' : 'failed its turn'));
          }
          if (input.until === 'idle' && idle()) return finish(report(turnEnded === 'error' ? 'failed its turn and is idle' : 'is idle'));
          if (input.until === 'text') {
            const found = this.#timeline.list(target.id).slice(since)
              .some((item) => item.kind === 'assistant' && item.text.toLowerCase().includes(wanted));
            if (found) return finish(report(`wrote "${oneLine(input.text, 80)}"`));
          }
        };
        // Polling keeps the conditions simple; the final assistant item lands a moment after run.end.
        const timer = setInterval(check, 300);
        const timeout = setTimeout(
          () => finish(report(`did not meet the condition (${input.until}) within the ${input.timeoutSeconds} s timeout`, 'timeout')),
          input.timeoutSeconds * 1000,
        );
        timer.unref?.();
        const onAbort = () => finish(report('was not reached (the user stopped this turn)', 'stopped'));
        if (signal?.aborted) return onAbort();
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    } finally {
      this.#waits.remove(waiter.id);
      this.#waiting.delete(waiter.id);
      this.#refreshContacts();
      this.#publishSummary(waiter);
    }
  }

  /** How the app names who a session that stopped is waiting for: the user, or the session it asked. */
  #waitingFor(coordinated: CoordinatedSession | null): string {
    const asked = coordinated?.waitingOnSession;
    return asked ? `the session "${oneLine(sessionLabel(asked), 80)}" (${asked.id})` : 'the user';
  }

  /** The repo or folder `name` (its label or id) of `record`'s multi-repo workspace, for start_session's `repo`. */
  #workspaceRepo(record: SessionRecord, name: string): Scope {
    const group = workspaceOf(this.#scopes, record.scopeId);
    if (!group) throw new Error('`repo` is only for sessions of a multi-repo workspace; leave it out to start a session in this repo or folder');
    const members = membersOf(this.#scopes, group);
    const wanted = name.toLowerCase();
    const found = members.find((scope) => scope.id === name)
      ?? members.find((scope) => scope.label.toLowerCase() === wanted)
      ?? members.find((scope) => scope.kind === 'repo' && scope.repo?.toLowerCase().split('/').pop() === wanted);
    if (!found) throw new Error(`no repo "${name}" in the multi-repo workspace ${group.label}; its repos: ${members.map((scope) => scope.label).join(', ') || 'none'}`);
    return found;
  }

  /** The <multi_repo_workspace> block a session of a multi-repo workspace (or of one of its repos) gets, or null. */
  #workspaceBlock(record: SessionRecord): string | null {
    // Sub-agents get it too: a review handed to one is where the other repos most need checking.
    if (record.hookRun) return null;
    const group = workspaceOf(this.#scopes, record.scopeId);
    if (!group) return null;
    return workspaceBlock({
      label: group.label,
      dir: group.path,
      repos: membersOf(this.#scopes, group).map(memberRepo),
      here: record.scopeId === group.id ? null : record.scopeId,
      instructions: readInstructions(group.path),
    });
  }

  /** A session as the coordination rules see it (coordination.ts), or null when there is none. */
  #coordinated(id: string): CoordinatedSession | null {
    const record = this.#records.get(id);
    if (!record) return null;
    const meta = this.#live.get(id)?.meta ?? this.#meta(record);
    const question = meta.questions.find((item) => !item.answeredAt && !item.dismissedAt);
    const approval = meta.approvals.find((item) => !item.decision);
    return {
      id: record.id,
      scopeId: record.scopeId,
      workspace: workspaceOf(this.#scopes, record.scopeId)?.id ?? null,
      kind: record.kind,
      archivedAt: record.archivedAt ?? null,
      running: this.#live.get(id)?.running ?? false,
      temporary: record.temporary === true,
      waitingOn: question?.question ?? (approval ? `approval of ${approval.title ?? 'a tool call'}` : null),
      waitingOnSession: question?.askedOf ? { id: question.askedOf.sessionId, title: question.askedOf.title } : null,
    };
  }

  // ---------- misc ----------

  /** Read-only presets list their tools explicitly; those sessions get no browser. */
  #uiAllowed(preset: Preset): boolean {
    return (!preset.tools?.length || preset.tools.includes('ui_open')) && !preset.excludeTools?.includes('ui_open');
  }

  /**
   * The browser tools a Copilot session reaches over the engine's MCP endpoint: the set PI sessions get, for the same
   * presets (a preset with a tool list but no ui_open gets none). `cdp` is left out of ui_open: it attaches to a window
   * that is already open, which could be the user's running app.
   */
  #copilotUiTools(record: SessionRecord): ReturnType<typeof createUiTools> {
    if (!this.#ui || record.sideOf || !this.#uiAllowed(this.preset(record.presetId, record.cwd, record.scopeId))) return [];
    return this.#uiTools(record).map((tool) => {
      if (tool.name !== 'ui_open') return tool;
      const { cdp: _cdp, ...properties } = ((tool.parameters as { properties?: Record<string, unknown> }).properties ?? {});
      return {
        ...tool,
        parameters: { ...(tool.parameters as object), properties } as never,
        execute: (callId: string, params: Record<string, unknown>, ...rest: unknown[]) =>
          (tool.execute as (...args: unknown[]) => unknown)(callId, { ...params, cdp: undefined }, ...rest),
      } as typeof tool;
    });
  }

  #uiTools(record: SessionRecord): ReturnType<typeof createUiTools> {
    if (!this.#ui) return [];
    const scope = this.#scopes.get(record.scopeId);
    return createUiTools({
      browser: this.#ui,
      sessionId: record.id,
      scopeId: record.scopeId,
      cwd: record.cwd,
      scopeLabel: scope?.label ?? sessionLabel(record),
      keepImage: (bytes) => this.#storeImages([{ data: bytes.toString('base64'), mimeType: 'image/png' }])[0]?.id ?? null,
    });
  }

  /**
   * Publishes the session's summary, coalescing a burst: the first publish is immediate, and whatever asks again in the
   * next `SUMMARY_COALESCE_MS` is sent once, at the end of the window, with the latest state of each session. A turn
   * boundary or a plan tick used to send one full summary each for every session involved (run.start, run.end's
   * contact refresh, usage, plan), and each full summary makes the page rebuild every derived over the session list.
   */
  #publishSummary(record: SessionRecord): void {
    if (this.#summaryTimer) {
      this.#summaryPending.set(record.id, record);
      return;
    }
    this.#emitSummary(record);
    this.#summaryTimer = setTimeout(() => {
      this.#summaryTimer = null;
      const pending = [...this.#summaryPending.values()];
      this.#summaryPending.clear();
      for (const item of pending) {
        // A session removed inside the window has nothing left to show (the page learns that from the action it asked for).
        if (this.#records.get(item.id) === item) this.#emitSummary(item);
      }
    }, SUMMARY_COALESCE_MS);
    this.#summaryTimer.unref?.();
  }

  #emitSummary(record: SessionRecord): void {
    this.#hub.publish({ type: 'session.updated', sessionId: record.id, session: this.summary(record) });
  }

  /** Tells the page that the folder `cwd` moved to another branch: every session running in it shows the new one. */
  republishBranchIn(cwd: string): void {
    // The folder just changed branch: read HEAD again instead of the cached one.
    invalidateHeadBranch(cwd);
    const target = path.resolve(cwd);
    for (const record of this.records()) {
      if (!record.archivedAt && path.resolve(record.cwd) === target) this.#publishSummary(record);
    }
  }

  /**
   * Adds one entry per name to the session's skill history. Returns whether it
   * changed anything, so the caller can persist and republish only when it did.
   */
  #logSkills(record: SessionRecord, names: string[], how: SkillUse['how'], file?: string): boolean {
    const fresh = [...new Set(names.map((name) => String(name ?? '').trim()).filter(Boolean))];
    if (fresh.length === 0) return false;
    const at = nowIso();
    const uses = record.skillUses ?? [];
    for (const name of fresh) uses.push({ at, name, how, ...(file ? { path: file } : {}) });
    record.skillUses = uses.slice(-MAX_SKILL_USES);
    return true;
  }

  /** Folds one tool call into the session's CLI and MCP usage, and republishes the summary when a new one appeared. */
  #logUsage(record: SessionRecord, toolName: string, input: Record<string, unknown>, refused: boolean): void {
    let fresh = false;
    for (const event of usageOf(toolName, input, this.#settings.get().cliTools, refused)) {
      const key = event.kind === 'cli' ? 'cliUses' : 'mcpUses';
      const before = record[key]?.length ?? 0;
      const names = new Set((record[key] ?? []).map((entry) => entry.name));
      record[key] = logUsage(record[key], event, nowIso());
      if ((record[key]?.length ?? 0) !== before && !names.has(event.name)) fresh = true;
    }
    if (!fresh) return;
    this.#save();
    this.#publishSummary(record);
  }

  async dispose(): Promise<void> {
    this.#disposed = true;
    clearTimeout(this.#boot);
    if (this.#dailySpendTimer) clearTimeout(this.#dailySpendTimer);
    this.#dailySpendTimer = null;
    if (this.#summaryTimer) clearTimeout(this.#summaryTimer);
    this.#summaryTimer = null;
    this.#summaryPending.clear();
    await this.#background.close();
    const closing: Promise<void>[] = [];
    for (const live of this.#live.values()) {
      live.unsubscribe();
      if (live.session) live.session.dispose();
      if (live.copilot) closing.push(this.#copilot.closeSession(live.copilot.id));
    }
    await Promise.allSettled(closing);
    this.#live.clear();
    this.#save();
    this.#flush();
    await this.#ui?.closeAll();
  }
}

/**
 * The user stored secrets by name; the values are in this process's environment,
 * so a shell command can use one without the agent ever reading it.
 */
const secretsGuidance = (names: string[], cards = true): string =>
  `The user stored these secrets in the app: ${names.map((name) => `\`${name}\``).join(', ')}. `
  + 'They are in the environment of your shell commands (`$NAME` in bash, `$env:NAME` in PowerShell). '
  + 'You never see their values and must not try to: never print, echo, log, write to a file or send them anywhere other than '
  + 'the service the user asked you to call. '
  + 'When output shows `***NAME***` or `***REDACTED***`, a credential was masked and the rest of the output is intact: keep going by passing `$NAME` to the command or request, '
  + 'or by using an authenticated tool or MCP server, instead of trying to read the value. '
  + (cards
    ? 'If you need a secret that is not in this list, call `ask_user_secret`: the user types it in a card, the engine stores it in this workspace\'s secrets, and you get only the name.'
    : 'If you need a secret that is not in this list, ask the user in your reply which one you need and why: they store it in this workspace\'s secrets.')
  + ' Never ask the user to paste a secret into the chat.';

/** What the agent hears after the user saved secrets: the names and how to use them, never a value. */
const secretReplyText = (request: SecretRequest): string => {
  const saved = request.saved ?? [];
  const skipped = request.skipped ?? [];
  const parts: string[] = [];
  if (saved.length) {
    parts.push(`In this workspace's secrets now: ${saved.map((name) => `\`${name}\``).join(', ')}. `
      + 'The value is in the environment of your shell commands (`$NAME` in bash, `$env:NAME` in PowerShell). '
      + 'You never see it and must not try to: never print, echo, log, write it to a file or send it anywhere other than the service it is for.');
  }
  if (skipped.length) parts.push(`Not saved (the user left it empty): ${skipped.map((name) => `\`${name}\``).join(', ')}.`);
  return parts.join(' ') || 'No secrets were saved.';
};

/** How the engine connects one of the user's own servers itself; null for one only an OAuth login reaches. */
function gatewayTransport(config: Record<string, unknown>): GatewayTransport | null {
  const strings = (value: unknown): Record<string, string> => (value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
    : {});
  if (config.type === 'stdio') {
    if (typeof config.command !== 'string' || !config.command) return null;
    const args = Array.isArray(config.args) ? config.args.filter((value): value is string => typeof value === 'string') : [];
    return { type: 'stdio', command: config.command, args, env: strings(config.env), ...(typeof config.cwd === 'string' && config.cwd ? { cwd: config.cwd } : {}) };
  }
  if (typeof config.url !== 'string' || config.oauth || config.auth) return null;
  return { type: 'http', url: config.url, headers: strings(config.headers) };
}

/** The user's own enabled servers set to load on demand, which Copilot sessions reach through the gateway. */
export function copilotGatewayServers(cwd: string, requested: string[] = [], scopeId?: string | null): GatewayServer[] {
  try {
    return sessionMcpConfig(cwd, requested, scopeId).servers.flatMap((server) => {
      // Installed plugin servers are loaded by the CLI itself, together with the plugin's folder context.
      if (server.scope === 'plugin') return [];
      const config = server.config as Record<string, unknown>;
      const transport = server.enabled && config.exposure === 'deferred' ? gatewayTransport(config) : null;
      return transport ? [{ name: server.name, origin: 'howlness' as const, transport, allow: null, hidden: server.disabledTools }] : [];
    });
  } catch {
    return [];
  }
}

/**
 * The user's enabled MCP servers in the ACP `session/new` shape. Copilot CLI
 * versions before ~1.0.120 ignore this list (they load their own config); newer
 * ones start the servers for the session. On-request servers come only when
 * `requested` names them (see sessionMcpConfig).
 */
export function copilotMcpServers(cwd: string, requested: string[] = [], scopeId?: string | null): Array<Record<string, unknown>> {
  try {
    const { servers } = sessionMcpConfig(cwd, requested, scopeId);
    const out: Array<Record<string, unknown>> = [];
    // Plugin servers are owned and launched by the Copilot CLI (its own switch and plugin context apply), so they are
    // never repeated in the ACP session list.
    for (const server of servers.filter((entry) => entry.enabled && entry.scope !== 'plugin')) {
      const config = server.config as Record<string, unknown>;
      // Reached through the gateway instead (ADR-0061), when the engine can connect it itself.
      if (config.exposure === 'deferred' && gatewayTransport(config)) continue;
      if (config.type === 'stdio') {
        const command = typeof config.command === 'string' ? config.command : '';
        if (!command) continue;
        const args = Array.isArray(config.args) ? config.args.filter((value): value is string => typeof value === 'string') : [];
        const env = config.env && typeof config.env === 'object'
          ? Object.entries(config.env as Record<string, unknown>)
            .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
            .map(([name, value]) => ({ name, value }))
          : [];
        out.push({ name: server.name, command, args, env });
      } else if (typeof config.url === 'string') {
        const headers = config.headers && typeof config.headers === 'object'
          ? Object.entries(config.headers as Record<string, unknown>)
            .filter(([, value]) => typeof value === 'string')
            .map(([name, value]) => ({ name, value: String(value) }))
          : [];
        out.push({ type: 'http', name: server.name, url: config.url, headers });
      }
    }
    return out;
  } catch {
    // a broken mcp.json must not stop a session from starting
    return [];
  }
}

/** The engine's own texts for "the user did not answer"; an elicitation cannot use them. */
function isDismissedAnswer(text: string): boolean {
  return text.startsWith('The user dismissed the question')
    || text.startsWith('The user stopped the turn');
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

const instructionSizes = (parts: HarnessPart[]): Record<string, number> => {
  const sizes: Record<string, number> = {};
  for (const part of parts) sizes[part.name] = (sizes[part.name] ?? 0) + tokensOfText(part.text);
  return sizes;
};

/** The repository's instruction files as the agent gets them. */
const repoInstructionTokens = (cwd: string): number => tokensOfText(instructionFiles(cwd));

/**
 * One PI model call's cost and tokens, as the provider reported them. A figure it did not send stays absent rather
 * than becoming a zero the thread would read as "this request was free".
 */
function requestUsage(usage: PiUsage | undefined): RequestUsage | undefined {
  if (!usage) return undefined;
  const cost = Number(usage.cost?.total);
  const input = Number(usage.input);
  const output = Number(usage.output);
  const result: RequestUsage = {
    ...(Number.isFinite(cost) && cost > 0 ? { costUsd: cost } : {}),
    ...(Number.isFinite(input) && input > 0 ? { tokensIn: input } : {}),
    ...(Number.isFinite(output) && output > 0 ? { tokensOut: output } : {}),
  };
  return Object.keys(result).length > 0 ? result : undefined;
}

function toolTitle(name: string, args: unknown): string {
  if (!args || typeof args !== 'object') return name;
  const value = args as Record<string, unknown>;
  if (name.startsWith('ui_')) return uiTitle(name, value);
  if (name === 'set_session_emoji') return typeof value.emoji === 'string' ? value.emoji : 'pick an emoji';
  if (name === 'pin_skill') return typeof value.name === 'string' ? value.name : 'a skill';
  if (typeof value.command === 'string') return value.command.slice(0, 140);
  if (typeof value.path === 'string') return value.path;
  if (typeof value.query === 'string') return value.query;
  if (typeof value.task === 'string') return String(value.task).slice(0, 140);
  if (typeof value.question === 'string') return String(value.question).slice(0, 140);
  return name;
}

function uiTitle(name: string, value: Record<string, unknown>): string {
  if (name === 'ui_open') {
    if (typeof value.cdp === 'string') return `attach ${value.cdp}`;
    return typeof value.url === 'string' ? value.url : typeof value.path === 'string' ? value.path : 'the running app';
  }
  if (name === 'ui_act') {
    const action = typeof value.action === 'string' ? value.action : 'act';
    const ref = typeof value.ref === 'string' ? ` ${value.ref}` : '';
    const text = typeof value.text === 'string' ? ` "${value.text.slice(0, 60)}"` : typeof value.url === 'string' ? ` ${value.url}` : '';
    return `${action}${ref}${text}`;
  }
  if (name === 'ui_assert') {
    const parts = [value.text, value.ref, value.role, value.url].filter((item): item is string => typeof item === 'string');
    return parts.length ? parts.join(' · ').slice(0, 140) : 'check the page';
  }
  if (name === 'ui_screenshot') return typeof value.label === 'string' ? value.label : typeof value.ref === 'string' ? value.ref : 'screenshot';
  if (name === 'ui_eval') return typeof value.expression === 'string' ? value.expression.slice(0, 100) : 'eval';
  if (name === 'ui_logs') return value.all === true ? 'all console entries' : 'new console errors';
  return name;
}

/** A backend name a tool gives: `pi` and `openrouter` are the same loop, `deepseek` is the other in-process PI provider. */
function parseBackend(value: string): BackendId | null {
  const name = value.trim().toLowerCase();
  if (name === 'openrouter' || name === 'pi') return 'openrouter';
  if (name === 'deepseek') return 'deepseek';
  if (name === 'copilot') return 'copilot';
  return null;
}

