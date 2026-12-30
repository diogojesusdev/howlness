import { modelThinking } from '@howlness/protocol';
import { totalUsd } from './format';
import { setClearedAt } from './clearedView.svelte';
import type { SettingsPageId, WorkspaceSettingsId } from './settingsNav';
import { confirmAction } from './ui/confirm.svelte';
import { picksFromSession } from './picks';
import { sessionCreateBody, type SessionCreatePayload } from './sessionCreate';
import { withBack, type SessionBack } from './sessionBack';
import { parseRefusalNotice, refusalDetail } from './refusal';
import type {
  AddressedStatus,
  MessageOrigin,
  AppState,
  Approval,
  ApprovalDecision,
  ApprovalMode,
  AgentMemoryState,
  AttachmentRef,
  BackendId,
  DesktopAttention,
  ArtifactContent,
  ChatPayload,
  ContextTier,
  CopilotResourceStatus,
  CopilotCliResources,
  CopilotCliToggleResult,
  CopilotStatus,
  DeletedArtifact,
  EngineEvent,
  Finding,
  BackendSwitchRequest,
  BackendSwitchResult,
  HandoffRequest,
  HandoffResult,
  HookDefinition,
  HookInfo,
  HookOrigin,
  HookRunRecord,
  HookRunSummary,
  SettingsSection,
  ModelInfo,
  McpPresetInfo,
  McpPresetInstallResult,
  McpServerInfo,
  Preset,
  QueuedMessage,
  RepoArtifact,
  RepoArtifactList,
  Question,
  QuestionAnswer,
  Review,
  ReviewCommentDraft,
  ReviewConfiguration,
  ReviewGroup,
  ReviewJiraImport,
  ReviewThread,
  ReviewFreshness,
  PostedReviewComment,
  RunState,
  Scope,
  SecretRequest,
  ScopeCapabilities,
  ScopeCapabilityRequest,
  ScopeCapabilityResult,
  SessionMetrics,
  SessionPlan,
  ResourceToggleRequest,
  SkillPersistentRequest,
  SkillPersistentResult,
  ResourceToggleResult,
  SessionSkills,
  SessionUsage,
  SessionMode,
  SessionSummary,
  SessionTrackerState,
  SideChatRequest,
  SideChatResult,
  Settings,
  SkillInfo,
  BackgroundCommand,
  SubagentInfo,
  TimelineItem,
  MessageQuote,
  SentQuote,
  CostReview,
} from '@howlness/protocol';
import { messageQuote } from '@howlness/protocol';
import { withQuote, type QuoteExtra } from './quoteDraft';
import { getContext } from 'svelte';
import { api as localApi, type ApiClient } from './api';
import { applyPulseLoad } from './animations';
import { resolveContext, resolveModel, resolveThinking } from './lastUsed';
import { engineInfo, isDesktop, nodeStatus, onEngineFailed, onEngineReady, onNotificationClick, type NodeStatus } from './boot';
import { notificationRef, notify, openNotification, setAttention } from './notify';
import { attentionOf } from './attention';
import { shouldNotify } from './notifyPolicy';
import { isHookSession } from './railSessions';

import { notifyTitle } from './notifyText';
import { leadRole } from './orchestration';
import { drawnAttachments, keepPending, leftQueue, optimisticRowId, pendingClientId, queueRowFor, userRowAttachments } from './pendingRows';
import { isUnread, markSeen, markUnread, sameSeen, SeenCache, writeSeen, type SessionsSeen } from './sessionsSeen';
import { movedInQueue } from './queueOrder';
import { sessionToRestore } from './restoreSession';
import { isVisibleSession, sessionReturn, visitSession, type SessionPlace } from './sessionReturn';
import { artifactRefOf, artifactSnapshot } from './fileQuote';
import { focusOwner, focusRequest, readFocusRequests, recordFocus, withoutFocus, writeFocusRequests, type FocusRequests } from './artifactFocus';
import { ChatCache } from './chatCache';
import { askedMeanwhile, chatLoadState, type ChatLoad } from './chatLoad';
import { sharedInstance } from './sharedInstance';
import { nextAppState, shouldReadOnFocus, stateRetryDelay } from './stateGuard';
import { orderScopesEdit, PendingEdits, removeScopeEdit, removeSessionEdit, renameScopeEdit, scopeMembersEdit, sessionEdit } from './optimistic';
import { messageDraft } from './drafts.svelte';
import { nextStepsTimelineItem, upsertNextItem } from './nextStepsTimeline';
import { buildSessionIndex } from './sessionIndex';
import { scopeViewAllowed } from './noWorkspace';
import { postStage } from './openspec/stageStart';

const isHookRun = (session: Parameters<typeof isHookSession>[0] | null | undefined): boolean => !!session && isHookSession(session);

/** Shared empty list so a window with no state builds the session index once, not on every read. */
const NO_SESSIONS: SessionSummary[] = [];

/** `artifacts` is the Files tab (labelled OpenSpec artifacts on an OpenSpec folder); `repoArtifacts` is the repo's Artifacts tab. `retro` and `validate` are the extra tabs of an OpenSpec folder (the change's Retro, and the workspace's `openspec validate` and `doctor` report). */
export type Tab = 'sessions' | 'source' | 'artifacts' | 'terminal' | 'repoArtifacts' | 'notes' | 'memory' | 'cost' | 'capabilities' | 'settings' | 'reviews' | 'retro' | 'validate';

/** How many quotes (conversation passages, files, line ranges) one message carries. The engine keeps the same cap. */
export const MAX_QUOTES = 10;

const EMPTY_METRICS: SessionMetrics = {
  contextTokens: 0,
  contextWindow: null,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  compactions: 0,
  costUsd: 0,
  credits: null,
  model: null,
  thinking: null,
};

export interface Toast {
  id: number;
  level: 'info' | 'warn' | 'error';
  /** The whole message when there is no `title`; otherwise the long form, kept for screen readers and tests. */
  text: string;
  /** What happened, in a few plain words. With it the toast is a title, an optional detail line and the session. */
  title?: string;
  /** One short line under the title: the call that was blocked and why. */
  detail?: string;
  /** The session it happened in, named under the message. */
  session?: string;
  /** A toast with a key replaces an older one with the same key, so a repeat does not stack. */
  key?: string;
  /** One button in the message: Undo, for something that was done at once because it can be taken back. */
  action?: ToastAction;
}

export interface ToastAction { label: string; run: () => void }

/** How long a message that can be acted on or must be read stays; the rest are only noticed. */
const TOAST_LONG_MS = 16000;
const TOAST_SHORT_MS = 4500;
/** What is left after the pointer or focus leaves a toast it was holding. */
const TOAST_AFTER_HOLD_MS = 5000;

/** Everything the chat view shows for one session, kept so returning to it is instant. */
interface ChatSnapshot {
  chat: ChatPayload | null;
  timeline: TimelineItem[];
  metrics: SessionMetrics;
  questions: Question[];
  secrets: SecretRequest[];
  approvals: Approval[];
  subagents: SubagentInfo[];
  background: BackgroundCommand[];
  queueItems: QueuedMessage[];
  steering: string[];
  plan: SessionPlan;
}

/** How many conversations stay cached: enough to go back and forth without a reload, small enough to forget. */
const CHAT_UPDATING_AFTER_MS = 600;
const CHAT_CACHE_LIMIT = 8;
type ScopeRailSelection = 'expand' | 'keep' | 'restore';

export class Store {
  /** side: the store of a side chat (ADR-0058): it never raises tray counts or desktop notifications of its own. */
  constructor(readonly api: ApiClient = localApi, readonly remote = false, readonly side = false) {}

  app = $state<AppState | null>(null);
  loading = $state(true);
  connected = $state(false);
  /**
   * `/api/state` has not brought the workspaces back yet (it answered with none, or not at all): the rail says so
   * and offers Retry instead of looking like the repos were removed. The conversation keeps working meanwhile.
   */
  stateRetrying = $state(false);
  error = $state<string | null>(null);
  node = $state<NodeStatus | null>(null);
  tab = $state<'workspace' | 'reviews' | 'cost' | 'settings'>('workspace');
  /** The section the app's Settings page shows. */
  settingsSection = $state<SettingsPageId>('models');
  /** Opens the app's Settings page on one of its sections. */
  openSettingsTab(section: SettingsPageId): void {
    if (this.settingsFocus && this.settingsFocus.section !== section) this.settingsFocus = null;
    this.settingsSection = section;
    this.tab = 'settings';
  }
  /** Opens the settings of the workspace on screen on one of their sections. */
  openWorkspaceSettings(section: WorkspaceSettingsId): void {
    this.tab = 'workspace';
    this.scopeSettingsSub = section;
    this.scopeView = 'settings';
  }
  /**
   * A `howlness:settings` link asking a settings list to show one entry: the list applies it (its filter) and
   * clears it. `nonce` makes two links to the same entry both count.
   */
  settingsFocus = $state<{ section: SettingsSection; name: string | null; level: 'app' | 'workspace' } | null>(null);
  /** Opens the app's settings, or this workspace's, on a list and optionally one entry of it. */
  openSettings(level: 'app' | 'workspace', section: SettingsSection, name: string | null): void {
    const scope = this.scopeId ? this.scope(this.scopeId) : null;
    if (level === 'workspace' && scope && !scope.internal) {
      this.settingsFocus = { section, name, level };
      this.openWorkspaceSettings(section);
      return;
    }
    this.settingsFocus = { section, name, level: 'app' };
    this.openSettingsTab(section);
  }
  scopeView = $state<Tab>('sessions');
  /**
   * Counts the views the user picked from the scope's tab row, and remembers the last one. Opening a workspace from the
   * rail shows its Sessions view once the engine has made (or found) its Workspace Master; a view picked while that was
   * happening is newer than the click, so it wins. See `#openWorkspaceMaster`.
   */
  #viewPicked = 0;
  #viewPickedTab: Tab = 'sessions';
  /** The view the user picked from the scope's tab row (not one the app chose for them). */
  pickScopeView(view: Tab): void {
    this.#viewPicked += 1;
    this.#viewPickedTab = view;
    this.scopeView = view;
  }
  /** The Workspace settings tab's subtab; a folder without OpenSpec only has the last two (`ScopePage` picks those). */
  /** Ctrl+1 to Ctrl+5: the workspace's labelled views, in the order their tabs show. */
  pickMainView(index: number): void {
    const id = (['sessions', 'source', 'artifacts', 'repoArtifacts', 'terminal'] as const)[index];
    if (!id || !this.scopeId || (id === 'terminal' && !this.terminalAvailable)) return;
    // "No workspace" has only some of the views: its shortcuts for the others do nothing.
    if (!scopeViewAllowed(id, !!this.scope(this.scopeId)?.internal)) return;
    this.tab = 'workspace';
    this.navEpoch += 1;
    this.pickScopeView(id);
  }
  scopeSettingsSub = $state<WorkspaceSettingsId>('stages');
  /** A file a message linked to: the Artifacts tab opens it, then clears this. */
  pendingFile = $state<{ path: string; from: number | null; to: number | null } | null>(null);
  scopeId = $state<string | null>(null);
  /** How the current workspace selection treats its existing expansion in the rail. */
  scopeRailSelection: ScopeRailSelection = 'expand';
  /** Bumped to unfold the selected workspace in the rail although the selection did not change. */
  railReveal = $state(0);
  #railWorkspaceRequest: { id: string } | null = null;
  sessionId = $state<string | null>(null);
  /**
   * The sessions the user was in, newest first: deleting or archiving the open session returns to the previous one
   * (see `sessionReturn`), so the user is never left on an empty "Loading…" pane.
   */
  #sessionHistory: SessionPlace[] = [];
  /**
   * One-step "came from" record: set only when a session card (Related sessions or an in-reply session link) opens
   * another session, never by the rail or other navigation, which clear it.
   */
  sessionBack = $state<SessionBack | null>(null);
  /** Internal: true while a card navigation is calling openSession/selectSession, so they do not clear sessionBack. */
  #keepBack = false;
  /**
   * Counts every move of the user's place (workspace, session, draft). A flow that starts something and opens it once the
   * engine answers reads this first and passes it back as `since`: if the user went somewhere else meanwhile, the
   * session that turns up late is added to the lists but never pulls them away from where they are.
   */
  navEpoch = $state(0);
  /** The folder whose project skills/agents the pickers and library show. */
  cwd = $state('');
  /**
   * A session being composed. `sessionId` is the id the engine will give it (or has given it): the rail draws that
   * real session in the draft's place as soon as it appears, so the "New session" row turns into it without a second row.
   */
  draft = $state<{ scopeId: string; prompt?: string; worktree?: boolean; sessionId?: string } | null>(null);
  /** A prompt waiting to land in a composer (see `prefillComposer`). */
  composerPrefill = $state<{ sessionId: string | null; text: string } | null>(null);
  /**
   * Bumped whenever the user hands the agent something to act on (a prompt, an answer, "let the agent decide", retry):
   * the open chat goes back to the newest output and follows it again, however far up the reader had scrolled.
   */
  followRequest = $state(0);

  timeline = $state<TimelineItem[]>([]);
  metrics = $state<SessionMetrics>({ ...EMPTY_METRICS });
  questions = $state<Question[]>([]);
  /** Secret requests waiting for the user (names and what they are for; never a value). */
  secrets = $state<SecretRequest[]>([]);
  approvals = $state<Approval[]>([]);
  subagents = $state<SubagentInfo[]>([]);
  /** The open session's background commands, oldest first. */
  background = $state<BackgroundCommand[]>([]);
  /** A command the side panel was asked to open (`command:<id>`). */
  pendingWork = $state<{ key: string } | null>(null);
  /** A sub-agent the side panel was asked to open in its Sub-agents tab (`agent:<session id>`, `legacy:<log item id>`; ADR-0085). */
  pendingSubagent = $state<{ key: string } | null>(null);
  streaming = $state<{ text: string; thinking: string }>({ text: '', thinking: '' });
  /** Messages waiting for the running turn to end, in order. */
  queueItems = $state<QueuedMessage[]>([]);
  /** What the agent has been told mid-turn. */
  steering = $state<string[]>([]);
  /** The goal and todo list the agent keeps visible for this session. */
  plan = $state<SessionPlan>({ goal: null, todos: [] });
  /** The prompt of this session being edited for a rewind, by its thread item id. */
  rewindEditing = $state<string | null>(null);
  /** An edited prompt waiting for the user's yes: what the rewind would remove and what it would send. */
  rewindPending = $state<{ itemId: string; text: string; attachments: AttachmentRef[]; quotes: SentQuote[]; messages: number; tools: number } | null>(null);
  /** The plans of sessions a card has expanded (a lead's launched list), read once and then kept live by the plan events. */
  watchedPlans = $state<Record<string, SessionPlan>>({});
  /** The repo's Artifacts collection (`artifactsScope`), newest update first; every session of the repo shares it. */
  repoArtifacts = $state<RepoArtifact[]>([]);
  /** Artifacts deleted from it, so an old link says "deleted" rather than "not found". */
  deletedArtifacts = $state<DeletedArtifact[]>([]);
  /** The scope `repoArtifacts` belongs to (null until loaded). */
  artifactsScope = $state<string | null>(null);
  /** How many notes the scope's agent memory holds (`memoryScope`), for the Memory tab's badge. */
  memoryCount = $state(0);
  /**
   * What one workspace switched for itself (`scopeCapabilitiesFor`), read when its Capabilities tab opens: the rows
   * carry Configure's answer, this workspace's override and the result, so nothing has to be compared by hand.
   */
  scopeCapabilities = $state<ScopeCapabilities | null>(null);
  scopeCapabilitiesFor = $state<string | null>(null);
  scopeCapabilitiesBusy = $state(false);
  /** The composer's skills and agents as the active workspace sees them (`scopePickersFor`). */
  scopeSkills = $state<SkillInfo[]>([]);
  scopePresets = $state<Preset[]>([]);
  scopePickersFor = $state<string | null>(null);
  /** The scope `memoryCount` belongs to (null until read). */
  memoryScope = $state<string | null>(null);
  /** Which sessions the user has read, per repo or folder; see `sessionsSeen`. */
  sessionsSeen = $state<Record<string, SessionsSeen>>({});
  /**
   * One compiled view of `app.sessions` (id, scope, children, leads, changes), rebuilt when the list changes. The rail,
   * its groups and cards and the mounted messages read this instead of filtering every session per row and per card.
   */
  sessionIndex = $derived(buildSessionIndex(this.app?.sessions ?? NO_SESSIONS));
  /** An artifact a link asked for: the Artifacts views select it, then clear this. */
  pendingArtifact = $state<{ id: string; panel: boolean } | null>(null);
  /**
   * The artifact each session asked to have focused while the user was elsewhere (`lib/artifactFocus.ts`): the side panel
   * opens on it when the user comes back to that session. Read and consumed by `components/RightPanel.svelte`.
   */
  artifactFocus = $state<FocusRequests>(readFocusRequests());
  /** The loaded chat payload: it says what this session's backend can do. */
  chat = $state<ChatPayload | null>(null);
  /** The session whose conversation could not be read, so the chat offers to try again instead of waiting for ever. */
  chatFailed = $state<string | null>(null);
  /** The conversation on screen is the last copy and the engine has not answered with the current one for a moment. */
  chatUpdating = $state(false);
  /** A workspace opened for the first time, while the engine makes the session it opens on. */
  openingScope = $state<string | null>(null);
  /** Whether the open session's conversation is here yet: an empty thread only means "empty" once it is `ready`. */
  get chatLoad(): ChatLoad {
    if (this.openingScope && this.openingScope === this.scopeId && !this.sessionId) return 'loading';
    return chatLoadState(this.sessionId, this.chat !== null, this.chatFailed);
  }
  /** Text snippets the user selected in the thread and attached to the next message. */
  get quotes(): MessageQuote[] { return messageDraft(this.sessionId, this.scopeId).quotes; }
  set quotes(value: MessageQuote[]) { messageDraft(this.sessionId, this.scopeId).quotes = value; }
  /** A Copilot CLI status probe is running (the Settings "Check again" button). */
  copilotBusy = $state(false);

  /** The catalog of the backend new sessions use. */
  models = $state<ModelInfo[]>([]);
  /** GitHub hosts as `/api/hosts` returned them (null until read): the Settings health uses what gh reports. */
  hosts = $state<{ hosts: string[]; available: { gh: boolean; hosts: string[] } } | null>(null);
  /** Catalogs of the other backend, fetched when an open session still runs on it. */
  otherModels = $state<Partial<Record<BackendId, ModelInfo[]>>>({});
  presets = $state<Preset[]>([]);
  skills = $state<SkillInfo[]>([]);
  mcp = $state<McpServerInfo[]>([]);
  mcpErrors = $state<string[]>([]);
  /** What the GitHub Copilot CLI keeps in its own folder on this machine (null until first loaded). */
  copilotResources = $state<CopilotResourceStatus | null>(null);
  /** The Copilot CLI's own skills and MCP servers (loaded on the Copilot backend only). */
  copilotCli = $state<CopilotCliResources | null>(null);
  copilotCliLoading = $state(false);
  /** One-click MCP servers (`GET /api/mcp-presets`). */
  mcpPresets = $state<McpPresetInfo[]>([]);
  picks = $state<{ presetId: string | null; model: string | null; thinking: string; contextLimit: number | null; contextTier: ContextTier | null; mode: SessionMode; skills: string[]; approvals: ApprovalMode | null }>({
    presetId: null,
    model: null,
    thinking: 'high',
    contextLimit: null,
    contextTier: null,
    mode: 'normal',
    skills: [],
    approvals: null,
  });
  runs = $state<RunState[]>([]);
  /**
   * Set while the user is deciding what a mid-turn model switch should do. `from` is the
   * pick to go back to if they cancel.
   */
  modelSwitch = $state<{ from: string | null; to: string } | null>(null);
  reviews = $state<Review[]>([]);
  /** "Review all with AI" groups, one per attempt, the newest first. */
  reviewGroups = $state<ReviewGroup[]>([]);
  reviewId = $state<string | null>(null);
  drafts = $state<ReviewCommentDraft[]>([]);
  toasts = $state<Toast[]>([]);

  lastSeq = 0;
  #socket: WebSocket | null = null;
  #retry = 0;
  #toastId = 0;
  #booted = false;
  #bootId: string | null = null;
  #endedRuns = new Set<string>();
  /** Prompts on screen before the engine confirmed them: clientId → the row the page drew for it. */
  #pending = new Map<string, 'history' | 'queue'>();
  /** Files carried by a queued prompt whose turn is starting, kept until the `message.user` row that shows it arrives. */
  #queueFiles = new Map<string, AttachmentRef[]>();
  /** How many sockets have opened: the second one is a reconnect after a restart. */
  #opens = 0;
  /** An empty state was confirmed: another `/api/state` without workspaces is no longer a raced read. */
  #emptySettled = false;
  /** Which wait of `STATE_RETRY_DELAYS_MS` comes next. */
  #stateStep = 0;
  #stateTimer: ReturnType<typeof setTimeout> | null = null;
  /** The retry read in flight, so focus and visibility firing together ask the engine once. */
  #stateRead: Promise<void> | null = null;
  /** When `/api/state` was last accepted, for `refreshOnFocus` (see `shouldReadOnFocus`). */
  #stateAt = 0;
  /** Seen maps read from localStorage before the user marks anything in that scope (see `seenSessions`). */
  #seenCache = new SeenCache();
  #trayTimer: ReturnType<typeof setTimeout> | null = null;
  #eventListeners = new Set<(event: EngineEvent) => void>();
  /** Recent conversations, so a session that is opened again shows at once instead of blanking and reloading. */
  #chats = new ChatCache<ChatSnapshot>(CHAT_CACHE_LIMIT);
  /** The session whose conversation the visible chat state belongs to (null while a draft is open). */
  #shownChat: string | null = null;
  #internalTurnRevision = 0;
  /** The side chat of each session, by the id of the session it was started from (ADR-0058). Never part of `app.sessions`. */
  sideSessions = $state<Record<string, SessionSummary>>({});
  /** Set when a side chat was just started: the side panel opens on it, then clears this. */
  pendingSide = $state<string | null>(null);
  /** Sessions whose Cost breakdown tab the user opened; the tab goes away when they close it (ADR-0049). */
  costPanels = $state<Record<string, true>>({});
  /** The session whose Cost breakdown the side panel should show now. */
  pendingCost = $state<string | null>(null);
  /** The session cost in the chat header: opens the breakdown, or closes it when it is the tab on screen. */
  toggleCostPanel(id: string, showing = false): void {
    if (showing) delete this.costPanels[id];
    else {
      this.costPanels[id] = true;
      this.pendingCost = id;
    }
  }
  /** On a side chat's own store: the store of the session it was started from, which holds the chat and starts a new one. */
  sideHost: Store | null = null;
  #sideStores = new Map<string, { id: string; store: Store; ready: Promise<Store> }>();

  /** Lets a feature module hear every engine event without the store knowing it. Returns the unsubscribe. */
  onEvent(listener: (event: EngineEvent) => void): () => void {
    this.#eventListeners.add(listener);
    return () => this.#eventListeners.delete(listener);
  }

  // ---------- boot ----------

  async boot(): Promise<void> {
    this.loading = true;
    this.error = null;
    this.node = null;
    try {
      await this.api.init();
      await this.loadState();
      this.connect();
      // A tray restart replaces the engine (new port and token): reload the UI onto it.
      if (isDesktop()) {
        await onEngineReady(() => {
          if (this.#booted) window.location.reload();
          this.#booted = true;
        });
        this.#booted = true;
        await onNotificationClick((ref) => openNotification(this, ref));
      }
      await this.openRememberedScope();
    } catch (error) {
      this.loading = false;
      this.error = error instanceof Error ? error.message : String(error);
      if (isDesktop()) {
        this.node = await nodeStatus();
        await onEngineFailed(async (message) => {
          this.error = message;
          this.node = await nodeStatus();
        });
      }
    }
  }

  /**
   * Opens the workspace the user last had open, else the first one; nothing when the engine has none. The app's own
   * folder (sessions with no workspace) is only opened when it is the one the user had open.
   */
  async openRememberedScope(): Promise<void> {
    const lastScope = localStorage.getItem('howlness.scope');
    const scope = this.app?.scopes.find((s) => s.id === lastScope)
      ?? this.app?.scopes.find((s) => !s.internal && !s.background)
      ?? null;
    if (scope) await this.selectScope(scope.id, scope.id === lastScope ? 'restore' : 'expand');
    else this.loading = false;
  }

  /** State reads started, and the newest one whose answer is shown. */
  #stateReads = 0;
  #shownRead = 0;
  /** What the user changed that the engine has not confirmed yet: shown at once, undone when it refuses. */
  #edits = new PendingEdits<AppState>(() => this.app);

  /**
   * Reads the engine state. `confirming` marks a read whose empty answer is believed: the retry that follows a
   * refused one, and the reads a user action asked for (`refreshState`). See `nextAppState`.
   */
  async loadState(confirming = false): Promise<void> {
    const read = (this.#stateReads += 1);
    const since = this.#edits.now();
    const incoming = await this.api.get<AppState>('/api/state');
    // Reads can overlap: an older answer that arrives late would put back what a newer one already changed.
    if (read < this.#shownRead) return;
    this.#shownRead = read;
    const decision = nextAppState(this.app, incoming, { settled: this.#emptySettled, confirming });
    if (decision.retry) {
      const shown = this.app?.scopes.length ?? 0;
      this.app = decision.state;
      this.stateRetrying = true;
      console.warn(`howlness: refused a state with no workspaces (${shown} shown before, 0 in the answer); asking the engine again`);
      this.#scheduleStateRetry();
      return;
    }
    this.#emptySettled = decision.state.scopes.length === 0;
    this.stateRetrying = false;
    this.#stopStateRetry();
    this.#stateAt = Date.now();
    const state = decision.state;
    this.#edits.reapply(state, since);
    const switched = !!this.app && this.backend !== (state.backend ?? state.settings.backend ?? 'openrouter');
    this.app = state;
    this.sideSessions = Object.fromEntries((state.sideChats ?? []).flatMap((chat) => (chat.sideOf ? [[chat.sideOf, chat]] : [])));
    this.models = state.models;
    if (switched) this.otherModels = {};
    // A draft opened before a backend switch holds a model of the old backend.
    if (switched && this.draft) this.picks = { ...this.picks, model: null, contextLimit: null, contextTier: null };
    this.fillDraftModel();
    void this.loadSessionModels();
    this.presets = state.presets;
    this.runs = state.runs;
    // A new engine means a new event sequence: the socket cursor starts over.
    if (this.#bootId && this.#bootId !== state.bootId) {
      this.lastSeq = 0;
      await this.refreshChat();
    }
    this.#bootId = state.bootId;
    this.applyTray();
    // The engine loads its PI runtime after the window appears, so the first
    // state can carry no models. Ask for the catalog in the background (the
    // request waits in the engine until the runtime is ready) instead of
    // leaving the picker empty until the next full state refresh.
    if (state.models.length === 0) void this.loadModels();
    // The refused state left the window with no workspace to show (a reload that read the engine too early):
    // now that the workspaces are back, open the one the user last had open, as boot does.
    if (confirming && this.scopeId === null && state.scopes.length > 0) await this.openRememberedScope();
  }

  /**
   * A draft opened before the catalog arrived has no model yet: give it the preferred model and the context size
   * that goes with it (a remembered token cap only fits while the model's window is large enough).
   */
  fillDraftModel(): void {
    if (!this.draft || this.picks.model) return;
    const model = resolveModel({ settings: this.app?.settings, backend: this.backend, catalog: this.models });
    const contextWindow = this.models.find((item) => `${item.provider}/${item.id}` === model)?.contextWindow ?? null;
    this.picks = {
      ...this.picks,
      model,
      thinking: modelThinking(model, this.picks.thinking),
      ...resolveContext({ settings: this.app?.settings, backend: this.backend, contextWindow }),
    };
  }

  /** The real session the open draft has become (it appeared in the state), or null while it is still only a draft. */
  get draftSession(): SessionSummary | null {
    const id = this.draft?.sessionId;
    return id ? this.session(id) : null;
  }

  /** Re-reads which GitHub hosts gh knows and whether it is installed; keeps the last answer on failure. */
  async loadHosts(): Promise<void> {
    try {
      this.hosts = await this.api.get<{ hosts: string[]; available: { gh: boolean; hosts: string[] } }>('/api/hosts');
    } catch {
      // Settings health keeps the last known answer
    }
  }

  async loadModels(): Promise<void> {
    try {
      const data = await this.api.get<{ models: ModelInfo[] }>('/api/models');
      if (data.models.length > 0) {
        this.models = data.models;
        this.fillDraftModel();
      }
    } catch {
      // the picker keeps the catalog it had; the next refresh retries
    }
  }

  /**
   * Reads both catalogs again after the model whitelist changed: the selected backend's list, and the one an open
   * session on the other backend shows (it was cached before the change).
   */
  async reloadCatalogs(): Promise<void> {
    this.otherModels = {};
    await this.loadModels();
    await this.loadSessionModels();
  }

  /** The catalog for the backend the open session runs on (new sessions use the selected backend's). */
  get pickerModels(): ModelInfo[] {
    const runtime = this.activeSession?.backend ?? this.backend;
    return runtime === this.backend ? this.models : (this.otherModels[runtime] ?? []);
  }

  /** An open session can run on the backend that is no longer selected: fetch that catalog for its picker. */
  async loadSessionModels(): Promise<void> {
    const runtime = this.activeSession?.backend;
    if (!runtime || runtime === this.backend || this.otherModels[runtime]?.length) return;
    try {
      const data = await this.api.get<{ models: ModelInfo[] }>(`/api/models?backend=${runtime}`);
      if (data.models.length > 0) this.otherModels = { ...this.otherModels, [runtime]: data.models };
    } catch {
      // the picker shows the session's current model only; the next refresh retries
    }
  }

  /**
   * Reads the state after something the user asked for (add, remove, rename, archive…). Its answer is believed:
   * removing the last repo really does empty the rail. Reads nobody asked for — boot, a reconnected socket, the
   * window coming back into view — refuse an empty answer once and ask again instead (see `nextAppState`).
   */
  async refreshState(): Promise<void> {
    try {
      await this.loadState(true);
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
    }
  }

  /**
   * Reads the state again after anything that can have changed it: the window coming back into view, the socket
   * reconnecting, the rail's Retry. A failing request keeps the window as it is and asks again on the ladder, so a
   * restarted or reloading engine heals itself instead of leaving an empty rail.
   */
  async retryState(): Promise<void> {
    this.#stopStateRetry();
    await this.#readState();
  }

  /**
   * The window came back into view (focus, visibilitychange). Reads `/api/state` only when the window cannot trust what
   * it shows: no socket (changes are not arriving), a refused or failed read (the ladder is waiting), no workspaces yet,
   * or a state older than `FOCUS_REFRESH_MS`. Switching windows used to re-read and rebuild the whole state every time.
   */
  async refreshOnFocus(): Promise<void> {
    const scopes = this.app?.scopes.length ?? 0;
    if (!shouldReadOnFocus({ connected: this.connected, scopes, retrying: this.stateRetrying, stateAt: this.#stateAt })) return;
    await this.retryState();
  }

  /** One look at the state after a refused or failed one, and the next wait if the window is still unsure. */
  async #readState(): Promise<void> {
    if (this.#stateRead) return this.#stateRead;
    const read = (async () => {
      try {
        // While the window is already unsure, this look is the one that settles it (see `nextAppState`).
        await this.loadState(this.stateRetrying);
      } catch (error) {
        this.stateRetrying = true;
        console.warn(`howlness: could not read the engine state (${error instanceof Error ? error.message : String(error)}); keeping the workspaces the window shows`);
      }
      if (this.stateRetrying) this.#scheduleStateRetry();
    })();
    this.#stateRead = read;
    try {
      await read;
    } finally {
      this.#stateRead = null;
    }
  }

  /** Waits before the next look; once the ladder is spent, the rail's Retry is the way back. */
  #scheduleStateRetry(): void {
    if (this.#stateTimer !== null) return;
    const delay = stateRetryDelay(this.#stateStep);
    if (delay === null) return;
    this.#stateStep += 1;
    this.#stateTimer = setTimeout(() => {
      this.#stateTimer = null;
      void this.#readState();
    }, delay);
  }

  #stopStateRetry(): void {
    if (this.#stateTimer !== null) clearTimeout(this.#stateTimer);
    this.#stateTimer = null;
    this.#stateStep = 0;
  }

  connect(): void {
    if (this.#socket) {
      this.#socket.onclose = null;
      this.#socket.close();
    }
    const url = `${this.api.wsUrl}?token=${encodeURIComponent(this.api.token)}&after=${this.lastSeq}`;
    const socket = new WebSocket(url);
    this.#socket = socket;
    socket.onopen = () => {
      this.connected = true;
      this.#retry = 0;
      this.#opens += 1;
      // Every open after the first is a reconnect (a self-update, a tray
      // restart): adopt whatever engine is answering now. loadState resets the
      // event cursor when its bootId changed.
      if (this.#opens > 1) {
        this.api.invalidateReads();
        void this.retryState();
      }
    };
    socket.onmessage = (message) => {
      try {
        const event = JSON.parse(String(message.data)) as EngineEvent;
        this.apply(event);
      } catch {
        // ignore malformed frames
      }
    };
    socket.onclose = () => {
      this.connected = false;
      const delay = Math.min(8000, 500 * 2 ** this.#retry++);
      setTimeout(() => this.connect(), delay);
    };
    socket.onerror = () => socket.close();
  }

  // ---------- events ----------

  /**
   * Tells the OpenSpec views of a scope to read again at once, for a change no file shows (a checkout to a branch whose
   * files match). Reads are not dropped here: the caller read them fresh just before. `seq` 0 marks the event as local.
   */
  refreshOpenSpec(scopeId: string): void {
    const event: EngineEvent = { type: 'openspec.changed', sessionId: '', seq: 0, at: new Date().toISOString(), scopeId, openspec: this.scope(scopeId)?.openspec ?? null };
    for (const listener of this.#eventListeners) {
      try {
        listener(event);
      } catch {
        // a listener's failure never stops the store
      }
    }
  }

  apply(event: EngineEvent): void {
    if (event.seq > this.lastSeq) this.lastSeq = event.seq;
    if (event.type === 'hello') return;
    if (event.type === 'openspec.changed') this.api.invalidateReads(`/api/scopes/${encodeURIComponent(event.scopeId)}/`);
    for (const listener of this.#eventListeners) {
      try {
        listener(event);
      } catch {
        // a listener's failure never stops the store
      }
    }
    // A side chat's events belong to its own store: they never touch the rail, the counts or the open session.
    if (!this.side) {
      const parent = (event.type === 'session.updated' ? event.session.sideOf : undefined) ?? this.#sideParentOf(event.sessionId);
      if (parent) {
        if (event.type === 'session.updated') this.upsertSession(event.session);
        const entry = this.#sideStores.get(parent);
        if (entry && entry.id === event.sessionId) entry.store.apply(event);
        this.#syncSide(parent);
        return;
      }
    }
    const isSelected = event.sessionId === this.sessionId;
    switch (event.type) {
      case 'openspec.changed': {
        const scope = this.scope(event.scopeId);
        if (scope) scope.openspec = event.openspec;
        return;
      }
      case 'scope.clone': {
        const scope = this.scope(event.scopeId);
        if (scope) scope.clone = event.clone;
        // A finished clone changes what the git overview shows: do not wait for the next poll.
        if (event.clone.state === 'ready') this.api.invalidateReads(`/api/scopes/${event.scopeId}/git`);
        return;
      }
      case 'session.updated': {
        this.upsertSession(event.session);
        this.applyTray();
        return;
      }
      case 'session.state': {
        const session = this.session(event.sessionId);
        if (session) {
          session.state = event.state;
          if (event.state === 'needs') session.hasQuestions = true;
        }
        this.applyTray();
        return;
      }
      case 'run.start': {
        const session = this.session(event.sessionId);
        if (session) {
          session.state = 'running';
          session.hasQuestions = false;
          session.awaitsApproval = false;
        }
        if (isSelected) {
          this.streaming = { text: '', thinking: '' };
          this.questions = [];
          this.secrets = [];
          this.approvals = [];
        }
        this.applyTray();
        return;
      }
      case 'text.delta': {
        if (isSelected) this.streaming = { ...this.streaming, text: this.streaming.text + event.text };
        return;
      }
      case 'thinking.delta': {
        if (isSelected) this.streaming = { ...this.streaming, thinking: this.streaming.thinking + event.text };
        return;
      }
      case 'message.end': {
        if (isSelected) {
          // The engine keeps the reasoning of this message as a `thinking` item ahead of the reply it led to, so
          // mirror it here from the deltas we already hold: the chat shows it as one quiet folded line.
          const thinking = this.streaming.thinking.trim();
          this.streaming = { text: '', thinking: '' };
          if (thinking) this.appendItem({ kind: 'thinking', id: `th_${event.seq}`, at: event.at, text: thinking });
          if (event.text.trim()) {
            this.appendItem({
              kind: 'assistant',
              id: event.itemId ?? `m_${event.seq}`,
              at: event.at,
              text: event.text,
              ...(event.statusSnapshots && { statusSnapshots: event.statusSnapshots }),
              model: event.settings?.model ?? this.session(event.sessionId)?.model ?? undefined,
              ...(event.settings ? { settings: event.settings } : {}),
              ...(event.usage ? { usage: event.usage } : {}),
              ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
            });
          }
        }
        return;
      }
      case 'tool.start': {
        if (isSelected) {
          this.appendItem({
            kind: 'tool',
            id: `t_${event.callId}`,
            at: event.at,
            callId: event.callId,
            name: event.name,
            title: event.title,
            args: event.args,
          });
        }
        return;
      }
      case 'tool.end': {
        if (isSelected) {
          const item = this.timeline.find((entry) => entry.kind === 'tool' && entry.callId === event.callId);
          if (item && item.kind === 'tool') {
            item.ok = event.ok;
            item.resultText = event.resultText;
            item.durationMs = event.durationMs;
            if (event.images?.length) item.images = event.images;
          }
        }
        return;
      }
      case 'usage': {
        // Only the open session moves the footer: another session's turn reports usage too, and it says nothing
        // about the conversation on screen.
        if (isSelected) {
          this.metrics = {
            ...this.metrics,
            inputTokens: this.metrics.inputTokens + event.input,
            outputTokens: this.metrics.outputTokens + event.output,
            cacheReadTokens: this.metrics.cacheReadTokens + event.cacheRead,
            cacheWriteTokens: this.metrics.cacheWriteTokens + event.cacheWrite,
            costUsd: this.metrics.costUsd + (event.costUsd || 0),
            // Copilot reports a running total, not an increment.
            credits: event.credits ?? this.metrics.credits,
          };
        }
        const session = this.session(event.sessionId);
        if (session) {
          session.costUsd = Number((session.costUsd + (event.costUsd || 0)).toFixed(6));
          session.tokens += event.input + event.output + event.cacheRead;
          if (event.credits != null) session.credits = event.credits;
        }
        return;
      }
      case 'context': {
        if (event.sessionId !== this.sessionId) return;
        this.metrics = {
          ...this.metrics,
          contextTokens: event.used,
          contextWindow: event.size,
        };
        return;
      }
      case 'question.asked': {
        if (isSelected) {
          this.questions = [...this.questions.filter((q) => q.id !== event.question.id), event.question];
          this.appendItem({ kind: 'question', id: `q_${event.question.id}`, at: event.at, question: event.question });
        }
        const session = this.session(event.sessionId);
        if (session) {
          session.state = 'needs';
          session.hasQuestions = true;
          // The session waits on this question, not on a tool permission it was asked about before.
          session.awaitsApproval = false;
        }
        this.applyTray();
        // A question asked of another session is that session's to answer: the user is not summoned for it.
        // A batch announces itself once, with how many questions it holds, not once per question.
        if (!event.question.askedOf && (event.question.batchIndex ?? 1) === 1) {
          const count = event.question.batchTotal ?? 1;
          this.#notify(
            event.sessionId,
            notifyTitle('question', session, count),
            count > 1 ? `${count} questions: ${event.question.question.slice(0, 160)}` : event.question.question.slice(0, 200),
            true,
          );
        }
        return;
      }
      case 'question.drafted': {
        for (const question of event.questions) {
          const pending = this.questions.find((item) => item.id === question.id);
          if (pending) {
            pending.draftAnswer = question.draftAnswer ?? null;
            pending.draftAttachments = question.draftAttachments;
          }
          const item = this.timeline.find((entry) => entry.kind === 'question' && entry.question.id === question.id);
          if (item && item.kind === 'question') {
            item.question.draftAnswer = question.draftAnswer ?? null;
            item.question.draftAttachments = question.draftAttachments;
          }
        }
        return;
      }
      case 'question.answered': {
        const question = this.questions.find((q) => q.id === event.questionId);
        if (question) {
          question.answer = event.answer;
          question.answerAttachments = event.attachments;
          question.answeredAt = event.at;
          if (event.answeredBy) question.answeredBy = event.answeredBy;
        }
        this.questions = this.questions.filter((q) => q.id !== event.questionId);
        const item = this.timeline.find((entry) => entry.kind === 'question' && entry.question.id === event.questionId);
        if (item && item.kind === 'question') {
          item.question.answer = event.answer;
          item.question.answerAttachments = event.attachments;
          item.question.answeredAt = event.at;
          if (event.answeredBy) item.question.answeredBy = event.answeredBy;
        }
        return;
      }
      case 'question.dismissed': {
        this.questions = this.questions.filter((q) => q.id !== event.questionId);
        const item = this.timeline.find((entry) => entry.kind === 'question' && entry.question.id === event.questionId);
        if (item && item.kind === 'question') item.question.dismissedAt = event.at;
        return;
      }
      case 'secret.asked': {
        if (isSelected) {
          this.secrets = [...this.secrets.filter((request) => request.id !== event.request.id), event.request];
          this.appendItem({ kind: 'secret', id: `s_${event.request.id}`, at: event.at, request: event.request });
        }
        const session = this.session(event.sessionId);
        if (session) {
          session.state = 'needs';
          session.hasQuestions = true;
          session.awaitsApproval = false;
        }
        this.applyTray();
        const names = event.request.entries.map((entry) => entry.name).join(', ');
        this.#notify(event.sessionId, notifyTitle('secret', session), names.slice(0, 200), true);
        return;
      }
      case 'secret.answered': {
        const apply = (request: SecretRequest) => {
          request.answeredAt = event.at;
          request.saved = event.saved;
          request.skipped = event.skipped;
        };
        const request = this.secrets.find((item) => item.id === event.requestId);
        if (request) apply(request);
        this.secrets = this.secrets.filter((item) => item.id !== event.requestId);
        const item = this.timeline.find((entry) => entry.kind === 'secret' && entry.request.id === event.requestId);
        if (item && item.kind === 'secret') apply(item.request);
        return;
      }
      case 'secret.dismissed': {
        this.secrets = this.secrets.filter((item) => item.id !== event.requestId);
        const item = this.timeline.find((entry) => entry.kind === 'secret' && entry.request.id === event.requestId);
        if (item && item.kind === 'secret') item.request.dismissedAt = event.at;
        return;
      }
      case 'approval.asked': {
        if (isSelected) {
          this.approvals = [...this.approvals.filter((a) => a.id !== event.approval.id), event.approval];
          this.appendItem({ kind: 'approval', id: `a_${event.approval.id}`, at: event.at, approval: event.approval });
        }
        const session = this.session(event.sessionId);
        if (session) {
          session.state = 'needs';
          session.hasQuestions = true;
          session.awaitsApproval = true;
        }
        this.applyTray();
        this.#notify(event.sessionId, notifyTitle('approval', session), `${event.approval.toolName}: ${event.approval.title}`, true);
        return;
      }
      case 'approval.resolved': {
        this.approvals = this.approvals.filter((a) => a.id !== event.approvalId);
        // Decided: the shield is done, and the engine sends the session's new summary next. A turn waits on one approval
        // at a time, and `approvals` holds the open ones of the session on screen (none for any other).
        const decided = this.session(event.sessionId);
        if (decided && this.approvals.length === 0) decided.awaitsApproval = false;
        const item = this.timeline.find((entry) => entry.kind === 'approval' && entry.approval.id === event.approvalId);
        if (item && item.kind === 'approval') item.approval.decision = event.decision;
        return;
      }
      case 'background': {
        if (!isSelected) return;
        const at = this.background.findIndex((item) => item.id === event.command.id);
        if (at < 0) this.background = [...this.background, event.command];
        else this.background[at] = event.command;
        return;
      }
      case 'subagent.start': {
        if (isSelected) {
          this.subagents = [...this.subagents, {
            childId: event.childId,
            parentId: event.sessionId,
            name: event.name,
            task: event.task,
            state: 'running',
            startedAt: event.at,
            tokens: 0,
            toolCalls: 0,
          }];
          this.appendItem({ kind: 'subagent', id: `sa_${event.childId}`, at: event.at, childId: event.childId, name: event.name, task: event.task, state: 'running' });
        }
        return;
      }
      case 'subagent.end': {
        const subagent = this.subagents.find((item) => item.childId === event.childId);
        if (subagent) {
          subagent.state = event.ok ? 'done' : 'error';
          subagent.endedAt = event.at;
          subagent.text = event.text;
          // The header's group reads how it ended (done/partial/blocked/ended): without these it would say one word for
          // every finished sub-agent until the next payload arrives.
          subagent.outcome = event.outcome ?? null;
          subagent.reason = event.reason ?? undefined;
        }
        const item = this.timeline.find((entry) => entry.kind === 'subagent' && entry.childId === event.childId);
        if (item && item.kind === 'subagent') {
          item.state = event.ok ? 'done' : 'error';
          item.text = event.text;
          item.outcome = event.outcome ?? null;
          item.reason = event.reason ?? undefined;
        }
        return;
      }
      case 'compaction': {
        if (isSelected && event.phase === 'end') {
          this.appendItem({ kind: 'compaction', id: `c_${event.seq}`, at: event.at });
        }
        return;
      }
      case 'queue': {
        if (isSelected) {
          const items = event.items ?? [];
          const confirmed = new Set(items.map((item) => item.clientId).filter((value): value is string => !!value));
          for (const clientId of confirmed) {
            // A prompt this page put in the thread was queued by the engine after all: the turn had just started.
            this.#settlePending(clientId);
          }
          // A queue event built before another optimistic send reached it must not swallow that send's row.
          const sending = this.queueItems.filter((item) => !!item.clientId && this.#pending.get(item.clientId) === 'queue' && !confirmed.has(item.clientId));
          // A queued prompt that leaves the queue starts its own turn, and the `message.user` row for it names no
          // attachments: keep the files its row carried, so the prompt keeps its pictures as a thread row too.
          for (const [clientId, files] of leftQueue(this.queueItems, items)) this.#queueFiles.set(clientId, files);
          this.queueItems = [...items, ...sending];
          this.steering = event.steering ?? [];
        }
        return;
      }
      case 'plan': {
        if (isSelected) this.plan = event.plan;
        if (event.sessionId in this.watchedPlans) this.watchedPlans[event.sessionId] = event.plan;
        // Keep the rail/card badges in step without a full state refresh.
        const session = this.session(event.sessionId);
        if (session) {
          session.goalStatus = event.plan.goal?.status ?? null;
          session.todosTotal = event.plan.todos.length;
          session.todosDone = event.plan.todos.filter((todo) => todo.status === 'completed').length;
        }
        return;
      }
      case 'artifacts': {
        if (event.scopeId === this.artifactsScope || event.scopeId === this.scopeId) {
          this.artifactsScope = event.scopeId;
          this.repoArtifacts = event.artifacts;
          this.deletedArtifacts = event.deleted;
        }
        const openId = (event as { openArtifactId?: string | null }).openArtifactId;
        if (openId) {
          const target = event.artifacts.find((item) => item.id === openId);
          const showing = event.scopeId === this.scopeId && this.scopeView === 'sessions'
            && !!target
            && (!this.sessionId || target.sessionId === this.sessionId || target.lastEditor?.sessionId === this.sessionId);
          const owner = target ? focusOwner(target) : null;
          // Looking at that session: the panel opens now. Anywhere else: nothing moves on screen, and the request waits
          // for the session that made it (the side panel applies it when the user comes back).
          if (showing) this.pendingArtifact = { id: openId, panel: true };
          else if (owner) this.#rememberFocus(recordFocus(this.artifactFocus, owner, openId));
        }
        return;
      }
      case 'memory.changed': {
        // The Memory tab keeps the count it shows in step without opening the tab.
        if (event.scopeId === this.memoryScope) void this.loadMemoryCount(event.scopeId, true);
        return;
      }
      case 'capabilities.changed': {
        if (event.scopeId === this.scopeCapabilitiesFor) void this.loadScopeCapabilities(event.scopeId, true);
        return;
      }
      case 'run.end': {
        if (event.runId) {
          const key = `${event.sessionId}:${event.runId}`;
          if (this.#endedRuns.has(key)) return;
          this.#endedRuns.add(key);
        }
        if (isSelected) {
          this.streaming = { text: '', thinking: '' };
          // Every queued prompt that starts its own turn has had its `message.user` row by now (a turn that is over
          // cannot still be waiting for the queue): nothing of it is left to hand on to a later row.
          this.#queueFiles.clear();
          void this.refreshChat();
        }
        const session = this.session(event.sessionId);
        if (session) {
          session.state = event.reason === 'error' ? 'error' : 'idle';
          if (event.reason === 'error') {
            session.hasQuestions = false;
            session.awaitsApproval = false;
          }
        }
        if (event.reason === 'done' && !event.quiet && event.sessionId !== this.sessionId) {
          const name = session?.title ?? 'A session';
          this.#notify(event.sessionId, notifyTitle('finished', session), name);
        }
        this.applyTray();
        return;
      }
      case 'notice': {
        // A hidden hook run is no session the user can open: its notices are not theirs to see.
        if (isHookRun(this.session(event.sessionId))) return;
        this.#sessionToast(event.level, event.text, event.sessionId);
        return;
      }
      case 'timeline.item': {
        // An item changed in place (a hook rewrote an answer) or was added outside a turn's own events (a hook row).
        if (isSelected) {
          const at = this.timeline.findIndex((item) => item.id === event.item.id);
          if (at >= 0) this.timeline = this.timeline.map((item, index) => (index === at ? event.item : item));
          else this.appendItem(event.item);
        }
        return;
      }
      case 'hook.notify': {
        this.#sessionToast('info', `${event.hook}: ${event.text}`, event.sessionId);
        this.#notify(event.sessionId, `Agentic hook · ${event.hook}`, event.text);
        return;
      }
      case 'hooks.changed': {
        if (this.hooksLoaded) void this.loadHooks();
        if (this.scopeCapabilitiesFor) void this.loadScopeCapabilities(this.scopeCapabilitiesFor, true);
        return;
      }
      case 'copilot.quota': {
        if (this.app) this.app.copilotQuota = event.quota;
        return;
      }
      case 'today-spend': {
        if (this.app) {
          this.app.todaySpend = event.spend;
          this.app.todaySpendByBackend = event.byBackend ?? {};
        }
        return;
      }
      case 'session-tracker.changed': {
        if (this.app) this.app.sessionTracker = event.tracker;
        return;
      }
      case 'message.user': {
        if (isSelected) {
          if (event.from === 'internal') this.#internalTurnRevision += 1;
          // The engine's row takes the place of the one this page drew while the send was in flight. It replaces that
          // item in place (the thread keys the row by its clientId), so no node is removed and the view cannot clamp.
          const drawn = event.clientId ? this.timeline.findIndex((item) => item.id === optimisticRowId(event.clientId!)) : -1;
          const drawnRow = drawn >= 0 ? this.timeline[drawn] : event.clientId ? queueRowFor(this.queueItems, event.clientId) : undefined;
          // The engine names the row's files, so a prompt that arrives after a reload, from another window or straight
          // out of the queue draws its chips on its own. An engine older than that names none: the row this page drew
          // for the send is the page's copy of them, and a prompt that was queued first has left the queue by the time
          // this row arrives, so its files were kept aside.
          const carried = drawnAttachments(drawnRow) ?? (event.clientId ? this.#queueFiles.get(event.clientId) : undefined);
          if (event.clientId) this.#queueFiles.delete(event.clientId);
          const row: TimelineItem = {
            kind: 'user',
            id: `u_${event.seq}`,
            at: event.at,
            text: event.text,
            attachments: userRowAttachments(event.attachments, carried),
            quotes: event.quotes,
            from: isOrigin(event.from) ? event.from : undefined,
            sender: event.sender ?? undefined,
            clientId: event.clientId ?? undefined,
            ...(event.midTask ? { midTask: true } : {}),
          };
          if (drawn >= 0) {
            this.#pending.delete(event.clientId!);
            this.timeline = this.timeline.map((item, index) => (index === drawn ? row : item));
          } else {
            if (event.clientId) this.#pending.delete(event.clientId);
            this.appendItem(row);
          }
        }
        const session = this.session(event.sessionId);
        if (session) session.state = 'running';
        return;
      }
      case 'message.cancelled': {
        if (isSelected) {
          this.appendItem({
            kind: 'cancelled',
            id: `cx_${event.seq}`,
            at: event.at,
            text: event.text,
            runId: event.runId,
          });
        }
        // The cancelled turn's partial text is only ours to drop when the session is the one on screen.
        if (isSelected) this.streaming = { text: '', thinking: '' };
        return;
      }
      case 'next_steps': {
        if (isSelected) this.timeline = upsertNextItem(this.timeline, nextStepsTimelineItem(event));
        return;
      }
      case 'rewound': {
        if (isSelected) void this.refreshChat();
        return;
      }
      case 'config': {
        if (isSelected) this.appendItem({ kind: 'config', id: `cf_${event.seq}`, at: event.at, changes: event.changes, ...(event.reason ? { reason: event.reason } : {}) });
        return;
      }
      case 'links': {
        if (isSelected) {
          this.appendItem({ kind: 'links', id: `l_${event.seq}`, at: event.at, sessionIds: event.sessionIds, note: event.note });
        }
        return;
      }
    }
  }

  appendItem(item: TimelineItem): void {
    if (this.timeline.some((entry) => entry.id === item.id)) {
      this.timeline = this.timeline.map((entry) => (entry.id === item.id ? item : entry));
      return;
    }
    this.timeline = [...this.timeline, item];
  }

  upsertSession(session: SessionSummary): void {
    if (!this.app) return;
    if (!this.side) {
      // A side chat is not a session of the workspace: it is kept apart and drawn in the side panel only.
      if (session.sideOf) {
        this.sideSessions = { ...this.sideSessions, [session.sideOf]: session };
        return;
      }
      // "Keep as a normal session": it joins the workspace's sessions and its side panel goes.
      const kept = Object.entries(this.sideSessions).find(([, chat]) => chat.id === session.id);
      if (kept) this.#dropSide(kept[0]);
    }
    const index = this.app.sessions.findIndex((item) => item.id === session.id);
    if (index >= 0) this.app.sessions[index] = session;
    else this.app.sessions = [...this.app.sessions, session];
    // The engine may have written this summary before it got the user's change.
    this.#edits.reapply(this.app);
    if (this.sessionId === session.id) {
      this.picks = picksFromSession(this.picks, session);
    }
  }

  session(id: string | null): SessionSummary | null {
    return this.sessionIndex.session(id);
  }

  /** The OpenSpec change a session belongs to: its tag, or a sub-agent's spawner's. */
  changeOfSession(id: string | null): string | null {
    return this.sessionIndex.change(this.sessionIndex.session(id));
  }

  /**
   * What the user has read of a repo's sessions; read from storage once per scope until the user reads or marks one.
   * Every rail row asked for this on each render, twice, and each ask parsed the whole stored map again (3.7 ms of
   * JSON.parse for 150 rows).
   */
  seenSessions(scopeId: string): SessionsSeen {
    return this.sessionsSeen[scopeId] ?? this.#seenCache.get(scopeId);
  }

  /** The session is in front of the user: its last finished turn counts as read. */
  markSessionSeen(session: SessionSummary): void {
    const current = this.seenSessions(session.scopeId);
    const next = markSeen(current, session, this.#scopeSessions(session.scopeId));
    if (!sameSeen(current, next)) this.#saveSeen(session.scopeId, next);
  }

  /** "Mark as unread": the finished turn shows the unread mark until the session is opened again. */
  markSessionUnread(session: SessionSummary): void {
    const current = this.seenSessions(session.scopeId);
    const next = isUnread(session, current) ? current : markUnread(current, session, this.#scopeSessions(session.scopeId));
    if (!sameSeen(current, next)) this.#saveSeen(session.scopeId, next);
  }

  #scopeSessions(scopeId: string): SessionSummary[] {
    return this.sessionIndex.byScope.get(scopeId) ?? NO_SESSIONS;
  }

  #saveSeen(scopeId: string, seen: SessionsSeen): void {
    this.#seenCache.set(scopeId, seen);
    this.sessionsSeen[scopeId] = seen;
    writeSeen(scopeId, seen);
    this.applyTray();
  }

  scope(id: string | null): Scope | null {
    if (!id || !this.app) return null;
    return this.app.scopes.find((item) => item.id === id) ?? null;
  }

  get activeScope(): Scope | null {
    return this.scope(this.scopeId);
  }

  get activeSession(): SessionSummary | null {
    return this.session(this.sessionId);
  }

  /** The Terminal tab is offered (not on Linux; older engines did not say, which means offered). */
  get terminalAvailable(): boolean {
    return this.app?.terminal !== false;
  }

  /** The Copilot-only install: there is no PI backend (OpenRouter or DeepSeek) to choose, configure or hand a session to. */
  get copilotOnly(): boolean {
    return this.app?.edition === 'copilot';
  }

  /** The backend new sessions use. Older engine states only carry it in settings. */
  get backend(): BackendId {
    return this.app?.backend ?? this.app?.settings.backend ?? 'openrouter';
  }

  get scopeSessions(): SessionSummary[] {
    if (!this.app || !this.scopeId) return [];
    return [...(this.sessionIndex.byScope.get(this.scopeId) ?? NO_SESSIONS)]
      .filter((session) => session.kind !== 'review')
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }

  get workSessions(): SessionSummary[] {
    return this.scopeSessions.filter((session) => !session.archivedAt && session.kind !== 'workspace-master' && session.kind !== 'temporary' && !session.parentId);
  }

  get archivedSessions(): SessionSummary[] {
    return this.scopeSessions.filter((session) => !!session.archivedAt);
  }

  get workspaceMaster(): SessionSummary | null {
    return this.scopeSessions.find((session) => leadRole(session) === 'workspace-master' && !session.archivedAt) ?? null;
  }

  /**
   * The workspace's Workspace Master, started when it has none (it is one per workspace, so this never
   * adds a second), selected in the Sessions tab. Returns the session, which `prefillComposer` can then fill.
   */
  async openWorkspaceMaster(scopeId: string): Promise<SessionSummary> {
    this.#railWorkspaceRequest = null;
    return this.#openWorkspaceMaster(scopeId);
  }

  async #openWorkspaceMaster(scopeId: string, railRequest?: { id: string }): Promise<SessionSummary> {
    const since = this.navEpoch;
    const viewsPicked = this.#viewPicked;
    const open = async (session: SessionSummary) => {
      if (!railRequest || this.#railWorkspaceRequest === railRequest) {
        await this.openSession(scopeId, session.id, railRequest ? 'keep' : 'expand', since);
        // Opening a row shows its workspace in the Sessions view. A workspace opened for the first time asks the engine
        // for a Workspace Master, and a view picked while that request was out is newer than the click that opened the
        // row: a late arrival never moves the user, so that view is put back.
        if (railRequest && this.#viewPicked !== viewsPicked && this.scopeId === scopeId) this.scopeView = this.#viewPickedTab;
      }
    };
    // The POST is only get-or-create. A known Workspace Master opens without invalidating cached reads.
    const known = (this.app?.sessions ?? []).find((session) =>
      session.scopeId === scopeId && !session.archivedAt && leadRole(session) === 'workspace-master');
    if (known) {
      await open(known);
      return known;
    }
    if (railRequest) {
      // The first time, the engine makes the Workspace Master: the workspace is open meanwhile, its chat loading.
      this.#selectScopeId(scopeId, 'keep');
      this.#railWorkspaceRequest = railRequest;
      this.sessionId = null;
      this.draft = null;
      this.scopeView = 'sessions';
      this.resetChat();
      this.openingScope = scopeId;
      if (!this.remote) localStorage.setItem('howlness.scope', scopeId);
      void this.loadGit(scopeId).catch(() => undefined);
    }
    const { session } = await this.api.post<{ session: SessionSummary; created: boolean }>(`/api/scopes/${scopeId}/workspace-master`, {})
      .finally(() => { if (this.openingScope === scopeId) this.openingScope = null; });
    this.upsertSession(session);
    await open(session);
    void this.refreshState();
    return session;
  }

  /**
   * Deletes a session's conversation in place, keeping the session itself: the Clear dialog's "Delete history" on a
   * lead (Workspace Master or Change Master), which can never be deleted or archived. The row stays where it is, its
   * own cost and token totals reset (a Change Master's spend stays in its change's total, ADR-0051), and the next
   * message starts a fresh conversation.
   */
  /** Sessions this page asked to compact and that are not done yet. */
  compacting = $state<Record<string, boolean>>({});

  /** Summarizes a session's conversation now. Rejects with the engine's reason when it could not. */
  async compactSession(id: string): Promise<void> {
    this.compacting[id] = true;
    try {
      await this.api.post(`/api/sessions/${id}/compact`, {});
    } finally {
      delete this.compacting[id];
      if (this.sessionId === id) await this.refreshChat().catch(() => undefined);
    }
  }

  /** Turns Smart compact (the automatic fresh context, ADR-0096) on or off for one session. */
  async setSmartCompact(id: string, on: boolean): Promise<void> {
    try {
      this.upsertSession(await this.api.post<SessionSummary>(`/api/sessions/${id}/config`, { smartCompact: on }));
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
    }
  }

  async clearHistory(id: string): Promise<void> {
    await this.api.post(`/api/sessions/${id}/clear-history`, {});
    // A "Clear view" stamp from before the history was deleted would claim there is a conversation to show again.
    setClearedAt(id, null);
    this.#chats.delete(id);
    if (this.#shownChat === id) this.#shownChat = null;
    await this.refreshState();
    if (this.sessionId === id) {
      this.streaming = { text: '', thinking: '' };
      await this.refreshChat();
    }
  }

  get temporarySessions(): SessionSummary[] {
    return this.scopeSessions.filter((session) => session.kind === 'temporary' && !session.archivedAt);
  }

  get waitingCount(): number {
    // A question asked of another session (a launched session's parent) is answered there, not by the user.
    return (this.app?.sessions ?? []).filter((session) => session.state === 'needs' && !session.questionFor).length;
  }

  get runningCount(): number {
    return (this.app?.sessions ?? []).filter((session) => session.state === 'running').length;
  }

  /**
   * What a repo or folder has cost in total: every session it ever ran, archived and review sessions included,
   * because the money was spent either way. The rail's workspace row and the scope header both read this.
   */
  spend(scopeId: string | null): number {
    if (!scopeId) return 0;
    return (this.app?.sessions ?? [])
      .filter((session) => session.scopeId === scopeId)
      .reduce((sum, session) => sum + totalUsd(session.costUsd, session.credits), 0);
  }

  /** What the tray tooltip and the OS icon marks show; see `attentionOf`. */
  get attention(): DesktopAttention {
    const sessions = this.app?.sessions ?? [];
    return attentionOf(sessions, (session) => isUnread(session, this.seenSessions(session.scopeId)), this.runningCount);
  }

  applyTray(): void {
    if (this.side) return;
    // Several sessions update in bursts (usage, run start/end, questions):
    // one tray and icon update per burst is enough and avoids IPC churn.
    if (this.#trayTimer) return;
    this.#trayTimer = setTimeout(() => {
      this.#trayTimer = null;
      const attention = this.attention;
      applyPulseLoad(attention.running);
      void setAttention(attention);
    }, 250);
  }

  // ---------- navigation ----------

  #selectScopeId(id: string | null, rail: ScopeRailSelection = 'expand'): void {
    this.#railWorkspaceRequest = null;
    if (this.scopeId === id) return;
    this.scopeRailSelection = rail;
    this.scopeId = id;
  }

  /** The row already changed expansion. Only the newest pending row selection may open its workspace. */
  async openWorkspaceFromRail(id: string): Promise<void> {
    if (this.#railWorkspaceRequest?.id === id) return;
    if (this.scopeId === id) {
      this.#railWorkspaceRequest = null;
      return;
    }
    // A multi-repo workspace has no Workspace Master (ADR-0062): its row only opens it.
    if (this.app?.scopes.find((scope) => scope.id === id)?.members) {
      await this.selectScope(id, 'keep');
      return;
    }
    const request = { id };
    this.#railWorkspaceRequest = request;
    try {
      await this.#openWorkspaceMaster(id, request);
    } catch {
      if (this.#railWorkspaceRequest === request) await this.selectScope(id, 'keep');
    } finally {
      if (this.#railWorkspaceRequest === request) this.#railWorkspaceRequest = null;
    }
  }

  async selectScope(id: string, rail: ScopeRailSelection = 'expand'): Promise<void> {
    if (!this.#keepBack) this.sessionBack = null;
    this.navEpoch++;
    this.#selectScopeId(id, rail);
    this.sessionId = null;
    this.draft = null;
    this.stageDraft = null;
    // Settings are per workspace: the section a folder opens on is its own (a folder without OpenSpec has no stages).
    this.scopeSettingsSub = 'stages';
    const scope = this.app?.scopes.find((entry) => entry.id === id);
    this.cwd = scope?.path ?? '';
    void this.loadAgents(this.cwd);
    void this.loadSkills(this.cwd);
    void this.loadMcp(this.cwd);
    void this.loadScopePickers(this.cwd, this.scopeId);
    if (!this.remote) localStorage.setItem('howlness.scope', id);
    this.loading = false;
    this.scopeView = 'sessions';
    // The session the user last had open comes back; otherwise the most relevant one on offer, never simply the
    // newest one (see `sessionToRestore`). `sessionToRestore` leaves out archived, temporary, review and child rows.
    const pick = sessionToRestore(this.scopeSessions, localStorage.getItem(`howlness.session.${id}`));
    if (pick) await this.selectSession(pick.id);
    else this.resetChat();
    void this.loadGit(id).catch((error) => this.toast('error', error instanceof Error ? error.message : String(error)));
  }

  /**
   * Opens a session from the scope tree: switch scope and session in one step, so
   * a click in the tree loads the chat once instead of picking a session and
   * replacing it a moment later.
   */
  /** Starts keeping a session's plan in `watchedPlans`, which its card draws; a session that is gone just has none. */
  async watchPlan(sessionId: string): Promise<void> {
    if (sessionId in this.watchedPlans) return;
    this.watchedPlans[sessionId] = { goal: null, todos: [] };
    try {
      this.watchedPlans[sessionId] = await this.api.get<SessionPlan>(`/api/sessions/${encodeURIComponent(sessionId)}/plan`);
    } catch {
      delete this.watchedPlans[sessionId];
    }
  }

  /**
   * Opens a session from a session card or another in-reply session link, remembering the session the user came from
   * so its header can offer "Go back to …". Clicking the already-open session is a no-op.
   */
  async openSessionFromCard(scopeId: string, sessionId: string): Promise<void> {
    if (this.sessionId === sessionId) return;
    const from = this.activeSession
      ? { id: this.activeSession.id, scopeId: this.activeSession.scopeId }
      : this.sessionId && this.scopeId ? { id: this.sessionId, scopeId: this.scopeId } : null;
    const target = this.session(sessionId);
    this.sessionBack = target ? withBack(this.sessionBack, from, { id: sessionId, scopeId: target.scopeId }) : null;
    this.#keepBack = true;
    try {
      await this.openSession(scopeId, sessionId);
    } finally {
      this.#keepBack = false;
    }
  }

  /** `since`: the `navEpoch` from before the wait; when the user has moved on since, nothing is opened. */
  async openSession(scopeId: string, sessionId: string, rail: ScopeRailSelection = 'expand', since?: number): Promise<void> {
    if (since !== undefined && since !== this.navEpoch) return;
    if (!this.#keepBack) this.sessionBack = null;
    this.navEpoch++;
    this.scopeView = 'sessions';
    const changed = this.scopeId !== scopeId;
    this.#selectScopeId(scopeId, rail);
    if (changed) {
      this.draft = null;
      this.loading = false;
      if (!this.remote) localStorage.setItem('howlness.scope', scopeId);
      // Not awaited: the session has to be selected in the same synchronous step as the scope, or an OpenSpec folder
      // that puts earlier sessions away would see the one being opened as not open and archive it.
      void this.loadGit(scopeId).catch(() => undefined);
    }
    await this.selectSession(sessionId);
  }

  async selectSession(id: string | null, since?: number): Promise<void> {
    if (since !== undefined && since !== this.navEpoch) return;
    if (!this.#keepBack) this.sessionBack = null;
    this.navEpoch++;
    this.#railWorkspaceRequest = null;
    // A pending stage draft belongs to the draft composer: opening a session (or none) leaves it behind.
    this.stageDraft = null;
    if (!id) {
      this.draft = null;
      // Nothing is open here: do not remember a session that may be gone when the workspace is opened again.
      if (this.scopeId && !this.remote) localStorage.removeItem(`howlness.session.${this.scopeId}`);
      this.resetChat();
      return;
    }
    this.sessionId = id;
    this.draft = null;
    // A hook's session has no row in the rail: it is not the one to come back to when the scope is opened again.
    if (this.scopeId && !this.remote && !this.session(id)?.hookRun) localStorage.setItem(`howlness.session.${this.scopeId}`, id);
    const session = this.session(id);
    if (session && isVisibleSession(session)) this.#sessionHistory = visitSession(this.#sessionHistory, { id, scopeId: session.scopeId });
    if (session) {
      this.picks = {
        presetId: session.presetId ?? 'default',
        model: session.model ?? null,
        thinking: session.thinking ?? 'medium',
        contextLimit: session.contextLimit ?? null,
        contextTier: session.contextTier ?? null,
        mode: session.mode ?? 'normal',
        skills: session.skills ?? [],
        approvals: session.approvals ?? null,
      };
    }
    // A conversation seen before is shown at once; the refresh below then brings it up to date in place. The one
    // already on screen is left alone, so a reselect cannot rewind it to an older snapshot.
    if (this.#shownChat !== id && !this.#showCachedChat(id)) this.resetChat();
    void this.loadSessionModels();
    await this.refreshChat();
    if (this.sessionId !== id) return;
    if (session?.cwd) {
      this.cwd = session.cwd;
      void this.loadAgents(session.cwd);
      void this.loadSkills(session.cwd);
      void this.loadMcp(session.cwd);
      void this.loadScopePickers(session.cwd, session.scopeId);
    }
  }

  /** Points this remote store at one shared session, without touching local storage or local-only panels. */
  async openRemoteSession(id: string): Promise<void> {
    this.draft = null;
    this.sessionId = id;
    const session = this.session(id);
    if (session) {
      this.scopeId = session.scopeId;
      this.cwd = session.cwd ?? '';
      this.picks = {
        presetId: session.presetId ?? 'default',
        model: session.model ?? null,
        thinking: session.thinking ?? 'medium',
        contextLimit: session.contextLimit ?? null,
        contextTier: session.contextTier ?? null,
        mode: session.mode ?? 'normal',
        skills: session.skills ?? [],
        approvals: session.approvals ?? null,
      };
    }
    this.resetChat();
    await this.refreshChat();
    if (session?.cwd) {
      this.cwd = session.cwd;
      void this.loadAgents(session.cwd);
      void this.loadSkills(session.cwd);
      void this.loadMcp(session.cwd);
      void this.loadScopePickers(session.cwd, session.scopeId);
    }
  }

  /** The session a side chat id belongs to, when `sessionId` is a known side chat. */
  #sideParentOf(sessionId: string | undefined): string | undefined {
    if (!sessionId) return undefined;
    return Object.entries(this.sideSessions).find(([, chat]) => chat.id === sessionId)?.[0];
  }

  /** Hands a side chat store the newest summary and the models and presets of the workspace. */
  #syncSide(parent: string): void {
    const chat = this.sideSessions[parent];
    const entry = this.#sideStores.get(parent);
    if (!chat || !entry || entry.id !== chat.id || !this.app) return;
    const store = entry.store;
    store.app = { ...this.app, sessions: [chat], sideChats: [] };
    store.models = this.models;
    store.otherModels = this.otherModels;
    store.presets = this.presets;
  }

  #dropSide(parent: string): void {
    const { [parent]: _gone, ...rest } = this.sideSessions;
    this.sideSessions = rest;
    this.#sideStores.delete(parent);
  }

  /** The store that runs one session's side chat, made on first use and pointed at the side chat's conversation. */
  async sideStore(parent: string): Promise<Store | null> {
    const chat = this.sideSessions[parent];
    if (!chat || this.side) return null;
    const known = this.#sideStores.get(parent);
    if (known?.id === chat.id) {
      this.#syncSide(parent);
      return known.ready;
    }
    // A replaced chat gets a new store; asking again while it opens returns the same one.
    const store = new Store(this.api, true, true);
    store.sideHost = this;
    const entry = { id: chat.id, store, ready: Promise.resolve(store) };
    this.#sideStores.set(parent, entry);
    this.#syncSide(parent);
    entry.ready = store.openRemoteSession(chat.id).then(() => store);
    return entry.ready;
  }

  /**
   * Starts the side chat of the open session (replacing its old one) and opens the side panel on it. `blank` starts
   * without the main session's conversation. Returns the side chat's id so the caller can put a quote in its prompt box.
   */
  async startSideChat(blank: boolean, parent: string | null = this.sessionId): Promise<string | null> {
    if (!parent || this.side) return null;
    try {
      const result = await this.api.post<SideChatResult>(`/api/sessions/${parent}/side-chat`, { blank } satisfies SideChatRequest);
      this.sideSessions = { ...this.sideSessions, [parent]: result.session };
      await this.sideStore(parent);
      this.pendingSide = parent;
      return result.session.id;
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  /** "Keep as a normal session": the side chat joins the workspace's sessions and its panel goes. */
  async keepSideChat(parent: string): Promise<void> {
    const chat = this.sideSessions[parent];
    if (!chat) return;
    try {
      const result = await this.api.post<{ session: SessionSummary }>(`/api/sessions/${chat.id}/side-chat/keep`, {});
      this.upsertSession(result.session);
      await this.refreshState();
      this.toast('info', 'Side chat kept as a normal session');
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
    }
  }

  /** Throws a side chat away: the engine removes it and its history. */
  async discardSideChat(parent: string): Promise<void> {
    const chat = this.sideSessions[parent];
    if (!chat) return;
    try {
      await this.api.del(`/api/sessions/${chat.id}`);
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
      return;
    }
    this.#dropSide(parent);
  }

  resetChat(): void {
    this.#rememberChat();
    this.#shownChat = null;
    this.timeline = [];
    this.chat = null;
    this.metrics = { ...EMPTY_METRICS };
    this.questions = [];
    this.secrets = [];
    this.approvals = [];
    this.subagents = [];
    this.background = [];
    this.queueItems = [];
    this.steering = [];
    this.plan = { goal: null, todos: [] };
    this.streaming = { text: '', thinking: '' };
  }

  /** The open session's chat state, as the cache keeps it. */
  #snapshotChat(): ChatSnapshot {
    return {
      chat: this.chat,
      timeline: this.timeline,
      metrics: this.metrics,
      questions: this.questions,
      secrets: this.secrets,
      approvals: this.approvals,
      subagents: this.subagents,
      background: this.background,
      queueItems: this.queueItems,
      steering: this.steering,
      plan: this.plan,
    };
  }

  /** Keeps the conversation the visible state belongs to, so opening it again does not start from an empty chat. */
  #rememberChat(): void {
    if (!this.#shownChat) return;
    this.#chats.set(this.#shownChat, this.#snapshotChat());
  }

  /** Replaces the visible chat with a cached conversation; false when that session was not seen before. */
  #showCachedChat(id: string): boolean {
    const cached = this.#chats.get(id);
    if (!cached) return false;
    this.chat = cached.chat;
    this.timeline = cached.timeline;
    this.metrics = cached.metrics;
    this.questions = cached.questions;
    this.secrets = cached.secrets ?? [];
    this.approvals = cached.approvals;
    this.subagents = cached.subagents;
    this.background = cached.background;
    this.queueItems = cached.queueItems;
    this.steering = cached.steering;
    this.plan = cached.plan;
    this.streaming = { text: '', thinking: '' };
    this.#shownChat = id;
    return true;
  }

  async refreshChat(): Promise<void> {
    const id = this.sessionId;
    if (!id) return;
    // A question, secret or approval asked while this payload is in flight is drawn from its event and not in the answer:
    // keep it, or the refresh takes its card off the screen while the turn waits for it.
    const askedBefore = this.questions;
    const secretsBefore = this.secrets;
    const approvalsBefore = this.approvals;
    if (this.chatFailed === id) this.chatFailed = null;
    this.chatUpdating = false;
    // Said only when it takes a moment: most answers are here before the words could be read.
    const slow = setTimeout(() => { if (this.sessionId === id && this.chat !== null) this.chatUpdating = true; }, CHAT_UPDATING_AFTER_MS);
    try {
      let data: ChatPayload;
      let revision: number;
      do {
        revision = this.#internalTurnRevision;
        data = await this.api.get<ChatPayload>(`/api/sessions/${id}/chat`);
        if (this.sessionId !== id) return;
        // A previous run's refresh may have started before the internal turn's boundary was stored.
      } while (revision !== this.#internalTurnRevision);
      this.chat = data;
      // Read before the lists are replaced below.
      const questionsMeanwhile = askedMeanwhile(askedBefore, this.questions);
      const secretsMeanwhile = askedMeanwhile(secretsBefore, this.secrets);
      const approvalsMeanwhile = askedMeanwhile(approvalsBefore, this.approvals);
      // A prompt sent while this payload was in flight is not in it yet: keep the drawn row so a refresh never makes
      // the prompt vanish (and the thread shrink under the reader) just because the confirmation is slower.
      const drawn = this.timeline.filter((item) => pendingClientId(item) !== null && this.#pending.get(pendingClientId(item)!) === 'history');
      const drawnQueue = this.queueItems.filter((item) => pendingClientId(item) !== null && this.#pending.get(pendingClientId(item)!) === 'queue');
      this.timeline = keepPending(data.items, drawn);
      this.metrics = data.metrics;
      this.questions = data.questions;
      for (const question of [...askedBefore, ...questionsMeanwhile]) {
        if (question.answeredAt || question.dismissedAt) continue;
        if (!this.questions.some((entry) => entry.id === question.id)) this.questions = [...this.questions, question];
        if (this.timeline.some((item) => item.kind === 'question' && item.question.id === question.id)) continue;
        this.timeline = [...this.timeline, { kind: 'question', id: `q_${question.id}`, at: question.createdAt, question }];
      }
      this.secrets = data.secrets ?? [];
      for (const request of [...secretsBefore, ...secretsMeanwhile]) {
        if (request.answeredAt || request.dismissedAt) continue;
        if (!this.secrets.some((entry) => entry.id === request.id)) this.secrets = [...this.secrets, request];
        if (this.timeline.some((item) => item.kind === 'secret' && item.request.id === request.id)) continue;
        this.timeline = [...this.timeline, { kind: 'secret', id: `s_${request.id}`, at: request.createdAt, request }];
      }
      this.approvals = data.approvals;
      for (const approval of approvalsMeanwhile) {
        if (!this.approvals.some((entry) => entry.id === approval.id)) this.approvals = [...this.approvals, approval];
        if (this.timeline.some((item) => item.kind === 'approval' && item.approval.id === approval.id)) continue;
        this.timeline = [...this.timeline, { kind: 'approval', id: `a_${approval.id}`, at: approval.createdAt, approval }];
      }
      this.subagents = data.subagents;
      this.background = data.background ?? [];
      this.queueItems = keepPending(data.queue ?? [], drawnQueue);
      this.steering = data.steering ?? [];
      this.plan = data.plan ?? { goal: null, todos: [] };
      // Keep the cache in step with what the engine just said about this session.
      this.#shownChat = id;
      this.#rememberChat();
    } catch (error) {
      if (this.sessionId === id) this.chatFailed = id;
      this.toast('error', error instanceof Error ? error.message : String(error));
    } finally {
      clearTimeout(slow);
      if (this.sessionId === id) this.chatUpdating = false;
    }
  }

  /** A session's skill history: every skill it used, and when. */
  async sessionSkills(id: string): Promise<SessionSkills> {
    return this.api.get<SessionSkills>(`/api/sessions/${id}/skills`);
  }

  /** What a session used besides its own tools: skills, CLI tools and MCP servers, each with when and how often. */
  async sessionUsage(id: string): Promise<SessionUsage> {
    return this.api.get<SessionUsage>(`/api/sessions/${id}/usage`);
  }

  /** The OpenSpec change the draft session will belong to, when a button of that change opened it. */
  draftChange: { change: string; stage: string | null; subject?: string | null } | null = null;
  /** On-request MCP servers the draft session asks for (the K8s runbook draft needs `kubernetes`); cleared with the draft. */
  draftMcp: string[] | null = null;
  /** What the draft session may read about costs, when a cost review button opened it; cleared with the draft. */
  draftCostReview: CostReview | null = null;

  newSessionDraft(): void {
    if (!this.scopeId) return;
    this.sessionBack = null;
    this.navEpoch++;
    this.stageDraft = null;
    this.draftChange = null;
    this.draftMcp = null;
    this.draftCostReview = null;
    this.sessionId = null;
    this.resetChat();
    const settings = this.app?.settings;
    // The Settings choice if there is one, else the model, effort and context size last used on this backend.
    const model = resolveModel({ settings, backend: this.backend, catalog: this.models });
    const contextWindow = this.models.find((item) => `${item.provider}/${item.id}` === model)?.contextWindow ?? null;
    this.picks = {
      presetId: 'default',
      model,
      thinking: modelThinking(model, resolveThinking({ settings, backend: this.backend })),
      ...resolveContext({ settings, backend: this.backend, contextWindow }),
      mode: 'normal',
      skills: [],
      approvals: null,
    };
    this.draft = { scopeId: this.scopeId };
  }

  /**
   * A new session inside a repo or folder, from that row's own button: switch to
   * the scope first, then open the draft. Nothing is cloned or fetched yet; the
   * engine does that when the first message starts the session.
   */
  newSessionIn(scopeId: string, belongsTo: { change: string; stage: string | null; subject?: string | null } | null = null, mcp: string[] | null = null): void {
    if (!this.app?.scopes.some((scope) => scope.id === scopeId)) return;
    this.navEpoch++;
    const changed = this.scopeId !== scopeId;
    this.#selectScopeId(scopeId);
    if (changed) {
      this.sessionId = null;
      if (!this.remote) localStorage.setItem('howlness.scope', scopeId);
      this.loading = false;
    }
    this.scopeView = 'sessions';
    this.newSessionDraft();
    this.draftChange = belongsTo;
    this.draftMcp = mcp;
  }

  /**
   * Changes the model/thinking/mode/preset/skills/tool-approval mode, on the live session when there is one.
   * A model picked while the turn is running does not touch the live session yet: the user
   * is asked whether to interrupt it or defer the model to the next prompt (`resolveModelSwitch`).
   */
  async setPick(
    kind: 'presetId' | 'model' | 'thinking' | 'contextLimit' | 'contextTier' | 'mode' | 'skills' | 'approvals',
    value: string | string[] | number | null,
    options: { modelTiming?: 'now' | 'defer'; from?: string | null } = {},
  ): Promise<void> {
    const before = this.picks[kind];
    this.picks = { ...this.picks, [kind]: value };
    const id = this.sessionId;
    if (!id) {
      if (kind === 'model') {
        if (typeof value === 'string') this.picks.thinking = modelThinking(value, this.picks.thinking);
        const next = this.models.find((item) => `${item.provider}/${item.id}` === value);
        if (this.picks.contextLimit && (!next?.contextWindow || this.picks.contextLimit > next.contextWindow)) {
          this.picks = { ...this.picks, contextLimit: null };
        }
      }
      return;
    }
    if (kind === 'model' && !options.modelTiming && typeof value === 'string' && this.session(id)?.state === 'running') {
      this.modelSwitch = { from: typeof before === 'string' ? before : null, to: value };
      return;
    }
    try {
      const session = await this.api.post<SessionSummary>(`/api/sessions/${id}/config`, {
        [kind]: value,
        ...(options.modelTiming ? { modelTiming: options.modelTiming } : {}),
      });
      this.upsertSession(session);
    } catch (error) {
      // The pick was optimistic; a refused change must not leave the UI claiming it.
      this.picks = { ...this.picks, [kind]: options.from !== undefined ? options.from : before };
      this.toast('error', error instanceof Error ? error.message : String(error));
    }
  }

  /** Opens a prompt of the thread for editing: sending it rewinds the session to before it. */
  startRewindEdit(itemId: string): void {
    this.rewindEditing = itemId;
  }

  cancelRewindEdit(): void {
    this.rewindEditing = null;
    this.rewindPending = null;
  }

  /** The edited prompt is ready: counts what the rewind would remove and asks the user to confirm it. */
  askRewind(itemId: string, text: string, attachments: AttachmentRef[] = [], quotes: SentQuote[] = []): void {
    const from = this.timeline.findIndex((item) => item.id === itemId);
    if (from < 0 || (!text.trim() && !quotes.length)) return;
    const after = this.timeline.slice(from);
    this.rewindPending = {
      itemId,
      text: text.trim(),
      attachments,
      quotes,
      messages: after.filter((item) => item.kind === 'user' || item.kind === 'assistant').length,
      tools: after.filter((item) => item.kind === 'tool').length,
    };
  }

  cancelRewind(): void {
    this.rewindPending = null;
  }

  /** Rewinds the engine's session to before the prompt, then sends the edited one as the next message. */
  async confirmRewind(): Promise<void> {
    const pending = this.rewindPending;
    const id = this.sessionId;
    this.rewindPending = null;
    if (!pending || !id) return;
    try {
      await this.api.post(`/api/sessions/${id}/rewind`, { itemId: pending.itemId });
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
      return;
    }
    this.rewindEditing = null;
    await this.refreshChat();
    await this.sendMessage(pending.text, pending.attachments, pending.quotes);
  }

  /**
   * Applies the settings picked during the running turn now: the engine stops the turn, puts
   * them (and a model waiting for the next prompt) in force, and the work continues where it
   * stopped. Idle, there is nothing to stop, so it is a plain configure.
   */
  async applyPendingConfigNow(): Promise<void> {
    const id = this.sessionId;
    if (!id) return;
    try {
      const session = await this.api.post<SessionSummary>(`/api/sessions/${id}/config`, { applyNow: true });
      this.upsertSession(session);
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
      await this.refreshState();
    }
  }

  /** Cancels a mid-turn model switch: the model stays the one that was running. */
  cancelModelSwitch(): void {
    const pending = this.modelSwitch;
    this.modelSwitch = null;
    if (pending) this.picks = { ...this.picks, model: pending.from };
  }

  /**
   * Answers the mid-turn model switch. `interrupt` stops the turn, switches and asks the
   * agent to continue where it stopped; `defer` applies the model to the next prompt.
   */
  async resolveModelSwitch(choice: 'interrupt' | 'defer'): Promise<void> {
    const pending = this.modelSwitch;
    if (!pending) return;
    this.modelSwitch = null;
    const id = this.sessionId;
    if (!id) return;
    if (choice === 'defer') {
      await this.setPick('model', pending.to, { modelTiming: 'defer', from: pending.from });
      return;
    }
    // Abort, configure and retry, in that order: `configure` applies the model eagerly, and
    // `retry` refuses while the session still counts as running.
    try {
      await this.api.post(`/api/sessions/${id}/abort`, {});
    } catch (error) {
      this.picks = { ...this.picks, model: pending.from };
      this.toast('error', error instanceof Error ? error.message : String(error));
      return;
    }
    try {
      const session = await this.api.post<SessionSummary>(`/api/sessions/${id}/config`, { model: pending.to });
      this.upsertSession(session);
    } catch (error) {
      // The turn is stopped either way, so it is picked up again below on the old model.
      this.picks = { ...this.picks, model: pending.from };
      this.toast('error', `The turn was stopped, but the model did not change: ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      await this.api.post(`/api/sessions/${id}/retry`, {});
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
      await this.refreshState();
    }
  }

  cancelDraft(): void {
    this.draft = null;
    this.stageDraft = null;
  }

  /**
   * A stage whose prompt sits in the draft composer. Nothing exists until it is sent: the session, its stage tag and
   * the engine's gates all happen at send time, through the stage endpoint (which builds the follow-up when the stage
   * already ran). Abandoning the draft leaves nothing behind.
   */
  stageDraft = $state<{
    scopeId: string;
    change: string;
    stage: string;
    /** Why a follow-up is sent, when the stage already ran; null for the first run. */
    followUp: string | null;
    /** The full prompt, kept so the marker can switch back from the follow-up without another preview. */
    fullPrompt: string;
    /** The prompt of the mode showing (the follow-up's, or the full one after the switch). */
    prompt: string;
    full: boolean;
    enabled: boolean;
    waitText: string | null;
    /** The skill the stage runs with (the engine resolved it), pre-selected for the session; null = none. */
    skill: string | null;
  } | null>(null);

  /**
   * Opens the draft composer with a stage's composed prompt in it, ready to edit and send. It is a new, normal session:
   * its persona, model, effort, context and skill are the stage's own (from the preview), and the user can change them
   * with the composer's pickers instead of carrying over the hidden lead preset of the session they came from.
   */
  openStageDraft(input: {
    scopeId: string; change: string; stage: string; prompt: string; fullPrompt: string; followUp: string | null; enabled: boolean; waitText: string | null; skill: string | null;
    presetId: string; model: string | null; thinking: string; contextTier?: ContextTier | null; contextLimit?: number | null;
  }): void {
    this.sessionBack = null;
    this.navEpoch++;
    const { scopeId, change, stage, prompt, fullPrompt, followUp, enabled, waitText, skill, presetId, thinking } = input;
    this.stageDraft = { scopeId, change, stage, prompt, fullPrompt, followUp, enabled, waitText, skill, full: false };
    this.draftChange = null;
    this.draft = { scopeId };
    this.sessionId = null;
    this.tab = 'workspace';
    this.scopeView = 'sessions';
    const settings = this.app?.settings;
    const model = input.model ?? resolveModel({ settings, backend: this.backend, catalog: this.models });
    const contextWindow = this.models.find((item) => `${item.provider}/${item.id}` === model)?.contextWindow ?? null;
    const fallback = resolveContext({ settings, backend: this.backend, contextWindow });
    this.picks = {
      presetId,
      model,
      thinking,
      contextLimit: this.backend === 'copilot' ? null : input.contextLimit !== undefined ? input.contextLimit : fallback.contextLimit,
      contextTier: this.backend === 'copilot' ? (input.contextTier !== undefined ? input.contextTier : fallback.contextTier) : null,
      mode: 'normal',
      skills: skill ? [skill] : [],
      approvals: null,
    };
    this.composerPrefill = { sessionId: null, text: prompt };
  }

  /** The dialog's "Full prompt instead" switch, kept as a control on the marker. */
  setStageDraftFull(full: boolean): void {
    const current = this.stageDraft;
    if (!current || current.full === full) return;
    this.stageDraft = { ...current, full, prompt: full ? current.fullPrompt : current.prompt };
    // The prompt in the composer follows the mode, so an edit made in one is not silently sent as the other.
    this.composerPrefill = { sessionId: null, text: this.stageDraft.prompt };
  }

  // ---------- session actions ----------

  /**
   * Sends the pending stage draft: the edited text goes to the stage endpoint, which tags the session with its stage and
   * builds the follow-up when the stage already ran. Nothing of a stage start happens before this call.
   */
  async startStageDraft(text: string): Promise<SessionSummary | null> {
    const pending = this.stageDraft;
    if (!pending) return null;
    const prompt = text.trim();
    if (!prompt) return null;
    // Sending counts as moving on: a stage prompt still loading from an earlier click must not reopen the draft over it.
    const since = ++this.navEpoch;
    const sessionId = newSessionId();
    if (this.draft) this.draft = { ...this.draft, sessionId };
    let session: SessionSummary;
    try {
      session = await postStage(
        this.api,
        pending.scopeId,
        pending.change,
        pending.stage,
        {
          prompt,
          sessionId,
          ...(pending.followUp && !pending.full ? { followUp: true } : {}),
          // A stage runs one skill: the one picked in the composer, else the stage's own (the engine resolves it).
          ...(this.picks.skills.length === 1 ? { skill: this.picks.skills[0] } : {}),
          presetId: this.picks.presetId,
          model: this.picks.model,
          thinking: this.picks.thinking,
          ...(this.backend === 'copilot' ? { contextTier: this.picks.contextTier } : { contextLimit: this.picks.contextLimit }),
        },
      );
    } catch (error) {
      // No session was created: the draft stays a plain "New session" row so it can be sent again.
      if (this.draft?.sessionId === sessionId) this.draft = { scopeId: this.draft.scopeId };
      throw error;
    }
    this.upsertSession(session);
    void this.refreshState();
    if (since === this.navEpoch) {
      this.stageDraft = null;
      this.draft = null;
      await this.selectSession(session.id, since);
    }
    return session;
  }

  /**
   * Starts a session with its first prompt. A composer session inherits the picks of the session it was composed
   * beside (the default); `inheritPicks: false` starts from the step's own or the engine's defaults, and `launchedBy`
   * records the session that proposed it (the Next Steps session step).
   */
  async createSession(payload: SessionCreatePayload, options: { inheritPicks?: boolean; launchedBy?: string | null } = {}): Promise<void> {
    if (!this.scopeId) throw new Error('No workspace selected.');
    const scopeId = this.scopeId;
    const since = this.navEpoch;
    const inheritPicks = options.inheritPicks !== false;
    // A pending stage draft is sent as that stage, not as a plain session: the engine build and its tags apply.
    if (inheritPicks && this.stageDraft && this.stageDraft.scopeId === scopeId && payload.prompt) {
      const started = await this.startStageDraft(payload.prompt);
      if (started) return;
    }
    const quotes = payload.quotes?.length ? await this.expandQuotes(payload.quotes) : payload.quotes;
    const sessionId = newSessionId();
    if (inheritPicks && this.draft) this.draft = { ...this.draft, sessionId };
    let session: SessionSummary;
    try {
      session = await this.api.post<SessionSummary>(`/api/scopes/${scopeId}/sessions`, sessionCreateBody({
        payload, picks: this.picks, backend: this.backend, quotes, sessionId,
        draftChange: inheritPicks ? this.draftChange : null, draftMcp: inheritPicks ? this.draftMcp : null,
        draftCostReview: inheritPicks ? this.draftCostReview : null,
        inheritPicks, launchedBy: options.launchedBy ?? null,
      }));
    } catch (error) {
      // No session was created: the draft stays a plain "New session" row so it can be sent again.
      if (inheritPicks && this.draft?.sessionId === sessionId) this.draft = { scopeId: this.draft.scopeId };
      throw error;
    }
    this.upsertSession(session);
    // Selecting before the state refresh lands lets that refresh race the new session's subscription, and its live
    // items (approvals, questions, tools) never render; the draft row already shows the session from the upsert.
    await this.refreshState();
    // The draft the message was typed in is done with either way; the new session is only opened if the user stayed put.
    if (since === this.navEpoch) {
      if (inheritPicks) {
        this.draftChange = null;
        this.draftMcp = null;
        this.draftCostReview = null;
        this.draft = null;
      }
      await this.selectSession(session.id, since);
    }
  }

  /**
   * `mode` is what happens while a turn runs: `queue` waits for it to end, `steer` joins it at the agent's next step
   * (ADR-0053). Either way the prompt is a queue row until it is sent or read.
   */
  async sendMessage(text: string, attachments: AttachmentRef[] = [], quotes: SentQuote[] = [], mode: 'queue' | 'steer' | 'interrupt' = 'queue'): Promise<void> {
    const id = this.sessionId;
    if (!id) throw new Error('No session selected.');
    const session = this.session(id);
    if (!session) throw new Error('The selected session is no longer available.');
    // The prompt is on screen now, not when the engine answers: in the thread when it starts the turn, in the queue
    // when a turn is running (the engine queues it). The engine echoes `clientId` on the row it writes and that row
    // takes the place of this one.
    const clientId = clientMessageId();
    const rowId = optimisticRowId(clientId);
    const queued = session.state === 'running';
    const at = new Date().toISOString();
    this.#pending.set(clientId, queued ? 'queue' : 'history');
    if (queued) {
      const row: QueuedMessage = {
        id: rowId,
        clientId,
        text,
        createdAt: at,
        attachments: attachments.length ? attachments : undefined,
        quotes: quotes.length ? quotes : undefined,
        steering: mode === 'steer' || undefined,
      };
      // Where the engine puts it: messages joining the turn lead the ones waiting for its end.
      this.queueItems = row.steering
        ? [...this.queueItems.filter((item) => item.steering), row, ...this.queueItems.filter((item) => !item.steering)]
        : [...this.queueItems, row];
    } else {
      this.appendItem({
        kind: 'user',
        id: rowId,
        at,
        text,
        attachments: attachments.length ? attachments : undefined,
        quotes: quotes.length ? quotes : undefined,
        clientId,
      });
    }
    // The new row is drawn now: the chat goes back to it and follows the agent's answer.
    this.followRequest += 1;
    try {
      const sent = await this.expandQuotes(quotes);
      const result = await this.api.post<{ queued?: boolean }>(`/api/sessions/${id}/message`, { text, attachments, quotes: sent, clientId, ...(mode !== 'queue' ? { mode } : {}) });
      if (!result?.queued) session.state = 'running';
    } catch (error) {
      // Nothing was sent: take the row back, and the composer gives the reader exactly their prompt again.
      this.#settlePending(clientId);
      throw error;
    }
  }

  /** Drops the row drawn for a prompt that stopped being pending: the engine confirmed it, or the send failed. */
  #settlePending(clientId: string): void {
    this.#pending.delete(clientId);
    const rowId = optimisticRowId(clientId);
    if (this.timeline.some((item) => item.id === rowId)) this.timeline = this.timeline.filter((item) => item.id !== rowId);
    if (this.queueItems.some((item) => item.id === rowId)) this.queueItems = this.queueItems.filter((item) => item.id !== rowId);
  }

  // ---------- message queue ----------

  /** Sends one queued message now: it jumps the queue and interrupts the turn. */
  async sendQueuedNow(itemId: string): Promise<void> {
    const id = this.sessionId;
    if (!id) return;
    await this.api.post(`/api/sessions/${id}/queue/${encodeURIComponent(itemId)}/send`, {});
  }

  /** Every backend's catalog, for the hand-off dialog: an empty list means that backend is not ready. */
  async handoffCatalogs(): Promise<Record<BackendId, ModelInfo[]>> {
    const load = (backend: BackendId) => this.api.get<{ models: ModelInfo[] }>(`/api/models?backend=${backend}`)
      .then((data) => data.models ?? [])
      .catch(() => [] as ModelInfo[]);
    const [openrouter, deepseek, copilot] = await Promise.all([load('openrouter'), load('deepseek'), load('copilot')]);
    return { openrouter, deepseek, copilot };
  }

  /**
   * "Continue on another backend/model": the engine summarises this session and starts a new one on the hand-off.
   * Opens the new session when it is ready.
   */
  async handoff(sessionId: string, request: HandoffRequest): Promise<HandoffResult> {
    const since = this.navEpoch;
    const result = await this.api.post<HandoffResult>(`/api/sessions/${sessionId}/handoff`, request);
    await this.refreshState();
    await this.selectSession(result.session.id, since);
    if (result.summaryError) this.toast('warn', `The hand-off summary was assembled without a model: ${result.summaryError}`);
    return result;
  }

  /**
   * "Switch this session to …": the same session moves to the other backend in place, keeping its chat, plan, artifacts
   * and totals. Its next turn runs on the target backend, primed with the conversation so far.
   */
  async switchBackend(sessionId: string, request: BackendSwitchRequest): Promise<BackendSwitchResult> {
    const result = await this.api.post<BackendSwitchResult>(`/api/sessions/${sessionId}/backend`, request);
    await this.refreshState();
    if (this.sessionId === sessionId) {
      // The pickers offer the target backend's models now, and the chat shows the note the engine put in the thread.
      await this.loadSessionModels();
      await this.refreshChat();
    }
    return result;
  }

  /** Steers one queued message: it joins the running turn without stopping it, and leaves the queue once it was read. */
  async steerQueued(itemId: string): Promise<void> {
    const id = this.sessionId;
    if (!id) return;
    await this.api.post(`/api/sessions/${id}/queue/${encodeURIComponent(itemId)}/steer`, {});
  }

  /** Shows a change of the queue at once and puts the old queue back when the engine refuses it. */
  async #changeQueue(sessionId: string, change: (items: QueuedMessage[]) => QueuedMessage[], send: () => Promise<{ queue: QueuedMessage[] }>): Promise<void> {
    const before = this.queueItems;
    const shown = change(before);
    this.queueItems = shown;
    // The engine publishes the queue whenever it moves on: what it said meanwhile is newer than either copy.
    const mine = this.queueItems;
    try {
      const { queue } = await send();
      if (this.sessionId === sessionId) this.queueItems = queue;
    } catch (error) {
      if (this.sessionId === sessionId && this.queueItems === mine) this.queueItems = before;
      throw error;
    }
  }

  async editQueued(itemId: string, text: string): Promise<void> {
    const id = this.sessionId;
    if (!id) return;
    await this.#changeQueue(id, (items) => items.map((item) => (item.id === itemId ? { ...item, text } : item)),
      () => this.api.put<{ queue: QueuedMessage[] }>(`/api/sessions/${id}/queue/${encodeURIComponent(itemId)}`, { text }));
  }

  async removeQueued(itemId: string): Promise<void> {
    const id = this.sessionId;
    if (!id) return;
    await this.#changeQueue(id, (items) => items.filter((item) => item.id !== itemId),
      () => this.api.del<{ queue: QueuedMessage[] }>(`/api/sessions/${id}/queue/${encodeURIComponent(itemId)}`));
  }

  /** Moves a queued message to a slot (0 is the next to run); a slot it already holds stays off the wire. */
  async moveQueuedTo(itemId: string, position: number): Promise<void> {
    const id = this.sessionId;
    if (!id) return;
    const ids = this.queueItems.map((item) => item.id);
    const next = movedInQueue(ids, itemId, position);
    if (next.every((other, index) => other === ids[index])) return;
    await this.#changeQueue(id, (items) => next.flatMap((wanted) => items.find((item) => item.id === wanted) ?? []),
      () => this.api.post<{ queue: QueuedMessage[] }>(`/api/sessions/${id}/queue/order`, { ids: next }));
  }

  /** Re-send the last prompt after a failure. */
  async retryLast(): Promise<void> {
    if (!this.sessionId) return;
    await this.api.post(`/api/sessions/${this.sessionId}/retry`, {});
    const session = this.session(this.sessionId);
    if (session) session.state = 'running';
    this.followRequest += 1;
  }

  // ---------- artifacts (repo-artifacts.ts in the engine) ----------

  /** What this session asked to have focused, or null; the side panel applies and consumes it. */
  waitingFocus(sessionId: string | null): string | null {
    return focusRequest(this.artifactFocus, sessionId);
  }

  /** The session's focus request is applied (or can never be): it is forgotten, quietly. */
  dropFocus(sessionId: string): void {
    this.#rememberFocus(withoutFocus(this.artifactFocus, sessionId));
  }

  #rememberFocus(next: FocusRequests): void {
    if (next === this.artifactFocus) return;
    this.artifactFocus = next;
    writeFocusRequests(next);
  }

  /** Loads a repo's Artifacts collection; later changes arrive as `artifacts` events. */
  async loadArtifacts(scopeId: string, force = false): Promise<void> {
    if (!force && this.artifactsScope === scopeId) return;
    if (this.artifactsScope !== scopeId) {
      this.repoArtifacts = [];
      this.deletedArtifacts = [];
    }
    this.artifactsScope = scopeId;
    try {
      const data = await this.api.get<RepoArtifactList>(`/api/scopes/${encodeURIComponent(scopeId)}/artifacts`);
      if (this.artifactsScope !== scopeId) return;
      this.repoArtifacts = data.artifacts;
      this.deletedArtifacts = data.deleted;
    } catch (error) {
      // The scope stays marked as loaded: clearing it re-ran the effect that calls this, so a folder whose artifacts
      // cannot be read was fetched (and toasted) in a tight loop. A forced reload or an `artifacts` event tries again.
      this.toast('error', error instanceof Error ? error.message : String(error));
    }
  }

  // ---------- agent memory (memory.ts in the engine) ----------

  /** Reads the folder's agent memory for its note count; later writes arrive as `memory.changed` events. */
  async loadMemoryCount(scopeId: string, force = false): Promise<void> {
    if (!force && this.memoryScope === scopeId) return;
    if (this.memoryScope !== scopeId) this.memoryCount = 0;
    this.memoryScope = scopeId;
    try {
      const data = await this.api.get<AgentMemoryState>(`/api/scopes/${encodeURIComponent(scopeId)}/memory`);
      if (this.memoryScope !== scopeId) return;
      this.memoryCount = data.memories.length;
    } catch {
      // A folder whose memory cannot be read shows no badge; the Memory tab itself says what went wrong.
      if (this.memoryScope !== scopeId) return;
      this.memoryScope = null;
      this.memoryCount = 0;
    }
  }

  readArtifact(scopeId: string, id: string): Promise<ArtifactContent> {
    return this.api.get<ArtifactContent>(`/api/scopes/${encodeURIComponent(scopeId)}/artifacts/${encodeURIComponent(id)}`);
  }

  // ---------- per-workspace capabilities (capability-scope.ts in the engine) ----------

  /** Reads what this workspace switched for itself, against Configure. Its tab calls this when it opens. */
  async loadScopeCapabilities(scopeId: string, force = false): Promise<void> {
    if (!scopeId) return;
    if (!force && this.scopeCapabilitiesFor === scopeId) return;
    this.scopeCapabilitiesBusy = true;
    try {
      const caps = await this.api.get<ScopeCapabilities>(`/api/scopes/${encodeURIComponent(scopeId)}/capabilities`);
      this.scopeCapabilitiesFor = scopeId;
      this.scopeCapabilities = caps;
    } catch (error) {
      if (this.scopeCapabilitiesFor !== scopeId) this.scopeCapabilities = null;
      this.toast('error', error instanceof Error ? error.message : String(error));
    } finally {
      this.scopeCapabilitiesBusy = false;
    }
  }

  /** Switches one capability for one workspace, then reads the rows again (and the badge, from the state). */
  async setScopeCapability(scopeId: string, request: ScopeCapabilityRequest): Promise<ScopeCapabilityResult | null> {
    try {
      const result = await this.api.post<ScopeCapabilityResult>(`/api/scopes/${encodeURIComponent(scopeId)}/capabilities`, request);
      await this.loadScopeCapabilities(scopeId, true);
      await this.loadScopePickers(this.cwd, scopeId);
      await this.refreshState();
      return result;
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  /** Follow Configure again for everything in this workspace. */
  async resetScopeCapabilities(scopeId: string): Promise<boolean> {
    try {
      await this.api.del(`/api/scopes/${encodeURIComponent(scopeId)}/capabilities`);
      await this.loadScopeCapabilities(scopeId, true);
      await this.loadScopePickers(this.cwd, scopeId);
      await this.refreshState();
      return true;
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  /** The user's edit; the engine refuses a stale `etag` unless `force`. */
  saveArtifact(scopeId: string, id: string, content: string, etag: string, force = false): Promise<ArtifactContent> {
    return this.api.put<ArtifactContent>(`/api/scopes/${encodeURIComponent(scopeId)}/artifacts/${encodeURIComponent(id)}`, {
      content, etag, force, sessionId: this.sessionId,
    });
  }

  async deleteArtifact(scopeId: string, id: string): Promise<void> {
    const data = await this.api.del<RepoArtifactList>(`/api/scopes/${encodeURIComponent(scopeId)}/artifacts/${encodeURIComponent(id)}`);
    if (this.artifactsScope === scopeId) {
      this.repoArtifacts = data.artifacts;
      this.deletedArtifacts = data.deleted;
    }
  }

  /** Deletes several artifacts in one call (select mode, Delete all in the Session artifacts panel). */
  async deleteArtifacts(scopeId: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const data = await this.api.post<RepoArtifactList>(`/api/scopes/${encodeURIComponent(scopeId)}/artifacts/delete`, { ids });
    if (this.artifactsScope === scopeId) {
      this.repoArtifacts = data.artifacts;
      this.deletedArtifacts = data.deleted;
    }
  }

  /** A download URL (the engine checks the app token in the query, like attachments). */
  artifactDownloadUrl(scopeId: string, id: string): string {
    return `${this.api.base}/api/scopes/${encodeURIComponent(scopeId)}/artifacts/${encodeURIComponent(id)}/raw?download=1&token=${encodeURIComponent(this.api.token)}`;
  }

  /** Opens an artifact: in the session's side panel when a session is open and it is one of its own, else in the tab. */
  async openArtifact(id: string): Promise<void> {
    this.tab = 'workspace';
    if (this.scopeId && this.artifactsScope !== this.scopeId) await this.loadArtifacts(this.scopeId);
    const artifact = this.repoArtifacts.find((item) => item.id === id);
    const deleted = this.deletedArtifacts.find((item) => item.id === id);
    if (!artifact && deleted) {
      this.toast('warn', `“${deleted.title}” was deleted on ${new Date(deleted.deletedAt).toLocaleString()}.`);
      return;
    }
    if (!artifact) {
      this.toast('warn', 'That artifact is not in this repo’s collection. It may belong to another repo or folder.');
      return;
    }
    const panel = this.scopeView === 'sessions' && !!this.sessionId;
    this.pendingArtifact = { id, panel };
    if (!panel) this.scopeView = 'repoArtifacts';
  }

  /**
   * Whole-artifact quotes are sent as a snapshot of the artifact at send time: the reference the composer shows is
   * swapped for its current text here.
   */
  async expandQuotes(quotes: SentQuote[]): Promise<SentQuote[]> {
    const scopeId = this.artifactsScope;
    return Promise.all(quotes.map(async (quote): Promise<SentQuote> => {
      const text = messageQuote(quote).text;
      const ref = artifactRefOf(text);
      if (!ref || ref.snippet || !scopeId) return quote;
      // The note stays with its quote: only the text becomes the snapshot.
      const swap = (next: string): SentQuote => (typeof quote === 'string' ? next : { ...quote, text: next });
      try {
        const data = await this.readArtifact(scopeId, ref.id);
        return swap(artifactSnapshot(data));
      } catch (error) {
        return swap(`${text} (could not be read when the message was sent: ${error instanceof Error ? error.message : String(error)})`);
      }
    }));
  }

  /** Remove one timeline item (a cancelled message the user deletes). */
  async deleteTimelineItem(itemId: string): Promise<void> {
    if (!this.sessionId) return;
    await this.api.del(`/api/sessions/${this.sessionId}/timeline/${encodeURIComponent(itemId)}`);
    this.timeline = this.timeline.filter((item) => item.id !== itemId);
  }

  /**
   * Adds a quote for the next message. `limit` is the longest text kept: a passage of the conversation is clipped at
   * 600 characters, a file snippet from the Artifacts tab is allowed more. Returns false when nothing was added
   * because the list is full (it is already there, or empty, counts as added).
   */
  addQuote(text: string, limit = 600, extra: QuoteExtra = {}): boolean {
    const next = withQuote(this.quotes, text, limit, MAX_QUOTES, extra);
    if (!next) return false;
    if (next !== this.quotes) this.quotes = next;
    return true;
  }

  removeQuote(index: number): void {
    this.quotes = this.quotes.filter((_, position) => position !== index);
  }

  clearQuotes(): void {
    this.quotes = [];
  }

  /**
   * Desktop notification, skipped while the user is looking at that session. `open` asks the
   * shell to bring the session forward when the notification is clicked.
   */
  #notify(sessionId: string, title: string, body: string, open = false): void {
    if (this.side) return;
    if (!shouldNotify({
      focused: typeof document !== 'undefined' && document.hasFocus(),
      visible: typeof document !== 'undefined' && !document.hidden,
      activeSessionId: this.sessionId,
      sessionId,
      hidden: isHookRun(this.session(sessionId)),
    })) return;
    void notify(title, body, open ? notificationRef(this.session(sessionId)) : null);
  }

  async steer(text: string): Promise<void> {
    if (!this.sessionId) return;
    await this.api.post(`/api/sessions/${this.sessionId}/steer`, { text });
  }

  async abort(): Promise<void> {
    if (!this.sessionId) return;
    await this.api.post(`/api/sessions/${this.sessionId}/abort`, {});
  }

  /** Stops whatever a session is doing, by id: the Checks strip stops a Checks session that is not the one on screen. */
  async abortSession(sessionId: string): Promise<void> {
    await this.api.post(`/api/sessions/${sessionId}/abort`, {});
  }

  /** Stops a running native orchestration run (`run_approach`); its card settles as stopped with partial results kept. */
  async stopApproachRun(runId: string): Promise<void> {
    if (!this.sessionId) return;
    await this.api.post(`/api/sessions/${this.sessionId}/approach-runs/${encodeURIComponent(runId)}/stop`, {});
  }

  /** Stops a running parallel checks run (`run_checks`, ADR-0090); its card settles with what had come back. */
  async stopCheckRun(runId: string): Promise<void> {
    if (!this.sessionId) return;
    await this.api.post(`/api/sessions/${this.sessionId}/check-runs/${encodeURIComponent(runId)}/stop`, {});
  }

  /** The combined report of a checks run of `sessionId`, and where it is kept, for reading it and handing it off. */
  async checkRunReport(sessionId: string, runId: string): Promise<{ text: string; where: string }> {
    return this.api.get<{ text: string; where: string }>(`/api/sessions/${encodeURIComponent(sessionId)}/check-runs/${encodeURIComponent(runId)}/report`);
  }

  /** Records the wizard's answers so far without submitting: the agent is still waiting. */
  async saveAnswers(answers: QuestionAnswer[]): Promise<void> {
    if (!this.sessionId) return;
    await this.api.post(`/api/sessions/${this.sessionId}/questions/answers`, { answers, submit: false });
  }

  /** Submits every answer of the call: the engine resolves the ask_user tool call once. */
  async submitAnswers(answers: QuestionAnswer[]): Promise<void> {
    if (!this.sessionId) return;
    await this.api.post(`/api/sessions/${this.sessionId}/questions/answers`, { answers, submit: true });
    const answered = new Set(answers.map((item) => item.questionId));
    this.questions = this.questions.filter((question) => !answered.has(question.id));
    this.followRequest += 1;
  }

  /**
   * Saves the secrets the user typed in a secret card: the values go to the engine once and are
   * never kept or shown again; only the names come back in the event and the request's record.
   */
  async answerSecrets(requestId: string, values: Array<{ name: string; value: string }>): Promise<void> {
    if (!this.sessionId) return;
    await this.api.post(`/api/sessions/${this.sessionId}/secrets/answer`, { requestId, values });
    this.secrets = this.secrets.filter((request) => request.id !== requestId);
    this.followRequest += 1;
  }

  /** "Let the agent decide" for every question of the call: it picks and carries on. */
  async decideQuestions(questions: Question[], text = 'You decide: pick the most sensible option and continue.'): Promise<void> {
    await this.submitAnswers(questions.map((question) => ({ questionId: question.id, answer: text })));
  }

  async decide(approvalId: string, decision: ApprovalDecision): Promise<void> {
    const id = this.sessionId;
    if (!id) return;
    const asked = this.approvals.find((approval) => approval.id === approvalId);
    const card = () => this.timeline.find((entry) => entry.kind === 'approval' && entry.approval.id === approvalId);
    const show = (value: ApprovalDecision | undefined) => {
      const item = card();
      if (item?.kind === 'approval') item.approval.decision = value;
    };
    this.approvals = this.approvals.filter((approval) => approval.id !== approvalId);
    show(decision);
    try {
      await this.api.post(`/api/sessions/${id}/approval`, { approvalId, decision });
    } catch (error) {
      // Not delivered: the card asks again.
      if (this.sessionId === id) {
        show(undefined);
        if (asked && !this.approvals.some((approval) => approval.id === approvalId)) this.approvals = [...this.approvals, asked];
      }
      throw error;
    }
  }

  async renameSession(id: string, title: string): Promise<void> {
    if (!this.app) return;
    await this.#edits.run(`session:${id}`, sessionEdit(this.app, id, { title }), () => this.api.post(`/api/sessions/${id}/rename`, { title }), () => this.refreshState());
  }

  /**
   * Leaves a session that is being archived or deleted, at once. When the engine then refuses it, `back` opens it
   * again, unless the user has gone somewhere else meanwhile.
   */
  #leave(ids: string[]): { back: (refused: string[]) => void } {
    const open = this.sessionId;
    const scopeId = this.scopeId;
    if (!open || !ids.includes(open)) return { back: () => undefined };
    void this.#returnAfter(ids).catch(() => undefined);
    const epoch = this.navEpoch;
    return { back: (refused) => { if (scopeId && refused.includes(open) && this.navEpoch === epoch) void this.openSession(scopeId, open); } };
  }

  /** Opens the session the user was in before `removed` (else the workspace's most recently active one), or none. */
  async #returnAfter(removed: string[]): Promise<void> {
    const next = sessionReturn({ history: this.#sessionHistory, removed, sessions: this.app?.sessions ?? [], scopeId: this.scopeId });
    if (next) await this.openSession(next.scopeId, next.id);
    else await this.selectSession(null);
  }

  async archiveSession(id: string, archived: boolean): Promise<void> {
    const worktree = archived ? this.session(id)?.worktree ?? null : null;
    if (!this.app) return;
    const sent = this.#edits.run(`session:${id}`, sessionEdit(this.app, id, { archivedAt: archived ? new Date().toISOString() : null }),
      () => this.api.post(`/api/sessions/${id}/archive`, { archived }), () => this.refreshState());
    const left = archived ? this.#leave([id]) : null;
    try {
      await sent;
    } catch (error) {
      left?.back([id]);
      throw error;
    }
    // A request to focus something in a session the user put away can never be honoured the way it was asked.
    if (archived) this.dropFocus(id);
    // The legacy tool's rule: archiving a worktree session offers to remove its worktree, with the same safety check.
    if (archived) this.toast('info', 'Session archived.', { label: 'Undo', run: () => void this.archiveSession(id, false).then(() => { const back = this.session(id); if (back) void this.openSession(back.scopeId, id); }) });
    if (worktree && await confirmAction({
      title: 'Remove its worktree from disk too?',
      body: 'It goes only when nothing is uncommitted and every commit is on the remote. The branch and the chat stay.',
      action: 'Remove worktree',
      cancel: 'Keep it',
      icon: 'worktree',
    })) {
      await this.removeWorktree(id);
    }
  }

  /**
   * Archives several sessions in one go (the rail's multi-select): each is put away, then the UI reloads once. Unlike
   * `archiveSession` it does not offer to remove each worktree (one prompt per row would bury the action); the
   * worktrees stay until a session is removed on its own. A session the engine refuses (a lead) is skipped.
   * Resolves with how many were archived.
   */
  async archiveSessions(ids: string[]): Promise<number> {
    const app = this.app;
    if (!app) return 0;
    const unique = [...new Set(ids.filter(Boolean))];
    const archivedAt = new Date().toISOString();
    // A lead is kept, and its row comes back: the rest still go.
    const { done } = await this.#changeSessions(unique, (id) => sessionEdit(app, id, { archivedAt }), (id) => this.api.post(`/api/sessions/${id}/archive`, { archived: true }));
    for (const id of done) this.dropFocus(id);
    return done.length;
  }

  /** Removes a session's worktree; the engine refuses (and says why) when work would be lost. */
  async removeWorktree(sessionId: string): Promise<boolean> {
    try {
      await this.api.del(`/api/sessions/${sessionId}/worktree`);
      this.toast('info', 'Worktree removed. The branch and the chat stay.');
      await this.refreshState();
      return true;
    } catch (error) {
      this.toast('warn', `The worktree was kept: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  /**
   * Puts a prompt in a composer for the user to edit before sending: the
   * session's (`sessionId`), or the new-session draft's (`null`).
   */
  prefillComposer(sessionId: string | null, text: string): void {
    this.composerPrefill = { sessionId, text };
  }

  /** One change for several sessions: all of them show it at once, the engine gets them one by one, and it reads the state once. */
  async #changeSessions(ids: string[], edit: (id: string) => Parameters<PendingEdits<AppState>['run']>[1], send: (id: string) => Promise<unknown>): Promise<{ done: string[]; errors: string[] }> {
    let settle = () => {};
    const settled = new Promise<void>((resolve) => { settle = resolve; });
    const sent = ids.map((id) => this.#edits.run('sessions', edit(id), () => send(id), () => settled));
    const left = this.#leave(ids);
    const results = await Promise.allSettled(sent);
    void this.refreshState().finally(settle);
    left.back(ids.filter((_, index) => results[index]!.status === 'rejected'));
    return {
      done: ids.filter((_, index) => results[index]!.status === 'fulfilled'),
      errors: results.flatMap((result) => (result.status === 'rejected' ? [result.reason instanceof Error ? result.reason.message : String(result.reason)] : [])),
    };
  }

  async deleteSession(id: string): Promise<void> {
    await this.deleteSessions([id]);
  }

  /**
   * Deletes several sessions in one go (the rail's multi-select and "delete all
   * archived"): the engine removes each, then the UI reloads once.
   */
  async deleteSessions(ids: string[]): Promise<void> {
    const unique = [...new Set(ids.filter(Boolean))];
    const app = this.app;
    if (unique.length === 0 || !app) return;
    const { done, errors } = await this.#changeSessions(unique, (id) => removeSessionEdit(app, id), (id) => this.api.del(`/api/sessions/${id}`));
    for (const id of done) {
      this.dropFocus(id);
      this.#chats.delete(id);
    }
    if (errors.length) throw new Error(unique.length > 1 ? `${errors.length} of ${unique.length} sessions were not deleted: ${errors[0]}` : errors[0]);
  }

  /**
   * Ctrl+P opens on the Sessions Tracker: asks the engine to refresh its map when stale. The answer is applied only
   * when no newer `session-tracker.changed` event arrived meanwhile; a failed request leaves the map as it is.
   */
  async refreshTracker(): Promise<void> {
    const before = this.app?.sessionTracker;
    if (!before?.enabled) return;
    try {
      const tracker = await this.api.post<SessionTrackerState>('/api/session-tracker/refresh', {});
      if (!this.app || this.app.sessionTracker !== before) return;
      this.app.sessionTracker = tracker;
    } catch {
      // Fail-soft: the palette keeps the grouping it already shows.
    }
  }

  async saveSettings(patch: Partial<Settings>): Promise<void> {
    // Plain values (a switch, a choice) show at once; keys and nested settings, which the engine rewrites, wait for its answer.
    const shown = this.app?.settings as Record<string, unknown> | undefined;
    const plain = Object.entries(patch).filter(([key, value]) => shown && key in shown && ['string', 'number', 'boolean'].includes(typeof value));
    const before = plain.map(([key]) => [key, shown![key]] as const);
    const put = (values: ReadonlyArray<readonly [string, unknown]>) => { if (this.app) Object.assign(this.app.settings, Object.fromEntries(values)); };
    put(plain);
    try {
      const settings = await this.api.post<Settings>('/api/settings', patch);
      if (this.app) this.app.settings = settings;
    } catch (error) {
      put(before);
      throw error;
    }
  }

  /**
   * Probe the local GitHub Copilot CLI (installed, signed in, version, account)
   * and refresh the app state, since the probe can change the backend's models.
   */
  async checkCopilot(): Promise<void> {
    if (this.copilotBusy) return;
    this.copilotBusy = true;
    try {
      const status = await this.api.get<CopilotStatus>('/api/copilot/status');
      await this.refreshState();
      // The probe just ran: its answer is fresher than whatever /api/state cached.
      if (this.app) this.app.copilot = status;
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
    } finally {
      this.copilotBusy = false;
    }
  }

  // ---------- scopes ----------

  /** Adds a repo or folder as a workspace (an existing one comes back as it is), and opens it unless `select` is false. */
  async addScope(input: { kind: 'repo' | 'folder'; host?: string; repo?: string; path?: string }, { select = true } = {}): Promise<Scope> {
    const scope = await this.api.post<Scope>('/api/scopes', input);
    await this.refreshState();
    if (select) await this.selectScope(scope.id);
    return scope;
  }

  /**
   * A session that belongs to no repo or folder ("+ New Session" at the top of the rail):
   * it runs in the app's own private folder, which the engine creates the first time it is
   * used. The rail shows it under "No workspace", never as a repo or folder of its own.
   */
  async newTopLevelSession(): Promise<void> {
    const scope = await this.api.post<Scope>('/api/scopes/scratch', {});
    await this.refreshState();
    this.newSessionIn(scope.id);
  }

  async removeScope(id: string): Promise<void> {
    if (!this.app) return;
    const wasOpen = this.scopeId === id;
    const sent = this.#edits.run('scopes', removeScopeEdit(this.app, id), () => this.api.del(`/api/scopes/${id}`), () => this.refreshState());
    if (wasOpen) {
      const next = this.app?.scopes.find((scope) => !scope.internal && !scope.background) ?? null;
      if (next) void this.selectScope(next.id).catch(() => undefined);
      else {
        this.#selectScopeId(null);
        this.sessionId = null;
        this.sessionBack = null;
        this.resetChat();
      }
    }
    const epoch = this.navEpoch;
    try {
      await sent;
    } catch (error) {
      if (wasOpen && this.navEpoch === epoch) void this.selectScope(id);
      throw error;
    }
  }

  async renameScope(id: string, label: string): Promise<void> {
    if (!this.app) return;
    await this.#edits.run('scopes', renameScopeEdit(this.app, id, label), () => this.api.post(`/api/scopes/${id}/rename`, { label }), () => this.refreshState());
  }

  /** A multi-repo workspace over repos already added: its own folder holds its sessions and shared instructions. */
  async createMultiRepo(label: string, members: string[]): Promise<Scope> {
    const scope = await this.api.post<Scope>('/api/scopes/multi-repo', { label, members });
    await this.refreshState();
    await this.selectScope(scope.id);
    return scope;
  }

  /** Sets which repos a multi-repo workspace holds; a repo taken out becomes an ordinary workspace again. */
  async setMultiRepoMembers(id: string, members: string[]): Promise<void> {
    if (!this.app) return;
    await this.#edits.run('scopes', scopeMembersEdit(this.app, id, members), () => this.api.put(`/api/scopes/${id}/members`, { members }), () => this.refreshState());
  }

  async reorderScopes(ids: string[]): Promise<void> {
    if (!this.app) return;
    await this.#edits.run('scopes', orderScopesEdit(this.app, ids), () => this.api.post<Scope[]>('/api/scopes/order', { ids }), () => this.refreshState());
  }

  // ---------- git ----------

  async loadGit(scopeId: string): Promise<unknown> {
    return this.api.cachedGet(`/api/scopes/${scopeId}/git`, 10_000);
  }

  async openIn(target: 'folder' | 'vscode', dir?: string, scopeId?: string): Promise<void> {
    const id = scopeId ?? this.scopeId;
    if (!id) return;
    try {
      await this.api.post(`/api/scopes/${id}/open`, { target, ...(dir ? { path: dir } : {}) });
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
    }
  }

  // ---------- agentic hooks ----------

  /** The user's agentic hooks (Configure → Agentic hooks), loaded when the tab first opens. */
  hooks = $state<HookInfo[]>([]);
  hooksDir = $state('');
  hooksLoaded = $state(false);

  async loadHooks(): Promise<void> {
    try {
      const data = await this.api.get<{ hooks: HookInfo[]; dir: string }>('/api/hooks');
      this.hooks = data.hooks;
      this.hooksDir = data.dir;
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
    } finally {
      this.hooksLoaded = true;
    }
  }

  async saveHook(id: string | null, hook: HookDefinition): Promise<HookInfo> {
    const saved = await this.api.post<HookInfo>('/api/hooks', { id, hook });
    await this.loadHooks();
    return saved;
  }

  /** Switches a hook on or off; `origin` picks the shipped hook when a user copy has the same id. */
  async setHookEnabled(id: string, enabled: boolean, origin: HookOrigin = 'user'): Promise<void> {
    const hook = this.hooks.find((item) => item.id === id && (item.origin ?? 'user') === origin);
    if (hook) hook.enabled = enabled;
    try {
      await this.api.post(`/api/hooks/${encodeURIComponent(id)}/enabled`, { enabled, origin });
    } catch (error) {
      if (hook) hook.enabled = !enabled;
      this.toast('error', error instanceof Error ? error.message : String(error));
    }
  }

  /** Back to the hook howlness ships (`revert`), or forward to the edit a revert replaced (`restore`). */
  async switchHookVersion(id: string, action: 'revert' | 'restore'): Promise<void> {
    try {
      await this.api.post(`/api/hooks/${encodeURIComponent(id)}/${action}`, {});
      this.toast('info', action === 'revert' ? 'Original hook restored. Restore my edit brings yours back.' : 'Your edit is back');
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
    }
    await this.loadHooks();
  }

  /** Runs a hook as written on sample values without applying anything it decides (Try it). */
  async dryRunHook(hook: HookDefinition, values: Record<string, string> = {}): Promise<HookRunRecord> {
    return (await this.api.post<{ run: HookRunRecord }>('/api/hooks/dry-run', { hook, values })).run;
  }

  async deleteHook(id: string): Promise<void> {
    await this.api.del(`/api/hooks/${encodeURIComponent(id)}`);
    await this.loadHooks();
  }

  async runHook(id: string): Promise<HookRunSummary[]> {
    const result = await this.api.post<{ runs: HookRunSummary[] }>(`/api/hooks/${encodeURIComponent(id)}/run`, {});
    await this.loadHooks();
    return result.runs;
  }

  async hookFile(id: string): Promise<string> {
    return (await this.api.get<{ text: string }>(`/api/hooks/${encodeURIComponent(id)}/raw`)).text;
  }

  async saveHookFile(id: string, text: string): Promise<HookInfo> {
    const saved = await this.api.put<HookInfo>(`/api/hooks/${encodeURIComponent(id)}/raw`, { text });
    await this.loadHooks();
    return saved;
  }

  async openHooksFolder(): Promise<void> {
    try {
      await this.api.post('/api/hooks/open', {});
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
    }
  }

  async hookRun(runId: string): Promise<HookRunRecord> {
    return this.api.get<HookRunRecord>(`/api/hooks/runs/${encodeURIComponent(runId)}`);
  }

  /** A chat with no workspace to work out a hook with the agent; the Workspaces tab opens on it. */
  async brainstormHook(input: { prompt: string; model: string | null; thinking: string | null; presetId: string | null }): Promise<void> {
    const since = this.navEpoch;
    const scope = await this.api.post<Scope>('/api/scopes/scratch', {});
    const model = this.backend === 'copilot' && input.model && !input.model.startsWith('copilot/') ? null : input.model;
    const session = await this.api.post<SessionSummary>(`/api/scopes/${scope.id}/sessions`, {
      prompt: input.prompt,
      title: 'Agentic hook',
      presetId: input.presetId,
      model,
      thinking: input.thinking,
      skills: ['agentic-hooks'],
      mode: this.picks.mode,
      approvals: this.picks.approvals,
    });
    await this.refreshState();
    if (since !== this.navEpoch) return;
    this.tab = 'workspace';
    await this.selectScope(scope.id);
    await this.selectSession(session.id);
  }

  // ---------- skills & agents ----------

  async loadSkills(cwd: string): Promise<void> {
    try {
      const data = await this.api.cachedGet<{ skills: SkillInfo[] }>(`/api/skills?cwd=${encodeURIComponent(cwd)}`);
      if (this.cwd === cwd) this.skills = data.skills;
    } catch {
      if (this.cwd === cwd) this.skills = [];
    }
  }

  async loadAgents(cwd: string): Promise<void> {
    try {
      const data = await this.api.cachedGet<{ agents: Preset[] }>(`/api/agents?cwd=${encodeURIComponent(cwd)}`);
      if (this.cwd === cwd) this.presets = data.agents;
    } catch {
      // Keep the last known list; the next refresh retries.
    }
  }

  /**
   * The composer's skills and agents as the active workspace sees them: a resource switched off in that workspace is
   * not offered, exactly as it is not loaded. Configure keeps its own app-wide lists (`skills`, `presets`).
   */
  async loadScopePickers(cwd: string, scopeId: string | null | undefined): Promise<void> {
    if (!scopeId) {
      this.scopeSkills = [];
      this.scopePresets = [];
      this.scopePickersFor = null;
      return;
    }
    const query = `cwd=${encodeURIComponent(cwd)}&scopeId=${encodeURIComponent(scopeId)}`;
    try {
      const [skills, agents] = await Promise.all([
        this.api.cachedGet<{ skills: SkillInfo[] }>(`/api/skills?${query}`),
        this.api.cachedGet<{ agents: Preset[] }>(`/api/agents?${query}`),
      ]);
      if (this.scopeId !== scopeId) return;
      this.scopeSkills = skills.skills;
      this.scopePresets = agents.agents;
      this.scopePickersFor = scopeId;
    } catch {
      // Keep the app-wide lists: the picker still works, it just cannot show this workspace's switches.
    }
  }

  async loadMcp(cwd: string): Promise<void> {
    void this.loadMcpPresets();
    try {
      const data = await this.api.cachedGet<{ servers: McpServerInfo[]; errors: string[] }>(`/api/mcp?cwd=${encodeURIComponent(cwd)}`);
      if (this.cwd === cwd) {
        this.mcp = data.servers;
        this.mcpErrors = data.errors ?? [];
      }
    } catch {
      if (this.cwd === cwd) {
        this.mcp = [];
        this.mcpErrors = [];
      }
    }
  }

  async loadMcpPresets(): Promise<void> {
    try {
      this.mcpPresets = (await this.api.cachedGet<{ presets: McpPresetInfo[] }>('/api/mcp-presets')).presets;
    } catch {
      // Keep the last known list; the next refresh retries.
    }
  }

  /** Installs a one-click MCP server (when missing) and saves its entry in the user's mcp.json. */
  async installMcpPreset(id: string): Promise<McpPresetInstallResult> {
    const result = await this.api.post<McpPresetInstallResult>(`/api/mcp-presets/${encodeURIComponent(id)}/install`, {});
    this.mcpPresets = this.mcpPresets.map((preset) => (preset.id === result.preset.id ? result.preset : preset));
    return result;
  }

  async loadCopilotResources(): Promise<void> {
    try {
      this.copilotResources = await this.api.get<CopilotResourceStatus>('/api/copilot/resources');
    } catch {
      // Keep the last known status; the next refresh retries.
    }
  }

  async refreshLibrary(): Promise<void> {
    this.api.invalidateReads('/api/agents?');
    this.api.invalidateReads('/api/skills?');
    this.api.invalidateReads('/api/mcp');
    await Promise.all([
      this.loadAgents(this.cwd),
      this.loadSkills(this.cwd),
      this.loadMcp(this.cwd),
      this.loadScopePickers(this.cwd, this.scopeId),
      this.loadCopilotResources(),
      this.backend === 'copilot' ? this.loadCopilotCli() : Promise.resolve(),
    ]);
  }

  async loadCopilotCli(): Promise<void> {
    this.copilotCliLoading = true;
    try {
      this.copilotCli = await this.api.get<CopilotCliResources>(`/api/copilot/cli-resources?cwd=${encodeURIComponent(this.cwd)}`);
    } catch (error) {
      this.copilotCli = { available: false, error: error instanceof Error ? error.message : String(error), skills: [], mcp: [] };
    } finally {
      this.copilotCliLoading = false;
    }
  }

  /** Enable or disable skills or MCP servers in the Copilot CLI itself, then reload. */
  async toggleCopilotCli(kind: 'skill' | 'mcp', names: string[], enabled: boolean): Promise<CopilotCliToggleResult | null> {
    try {
      const result = await this.api.post<CopilotCliToggleResult>('/api/copilot/cli-resources/toggle', { kind, names, enabled, cwd: this.cwd });
      if (result.failed.length) {
        this.toast('error', `${result.failed.length} not changed: ${result.failed[0]!.name} (${result.failed[0]!.error})`);
      }
      await this.refreshLibrary();
      return result;
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  /** Switch resources on or off (single ids, or a whole origin) and reload the lists. */
  async toggleResources(request: Omit<ResourceToggleRequest, 'cwd'>): Promise<ResourceToggleResult | null> {
    try {
      const result = await this.api.post<ResourceToggleResult>('/api/resources/toggle', { ...request, cwd: this.cwd });
      await this.refreshLibrary();
      return result;
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  /** Marks skills persistent (or not) for every workspace: sessions that read them keep their instructions across compactions. */
  async setSkillsPersistent(request: Omit<SkillPersistentRequest, 'cwd'>): Promise<SkillPersistentResult | null> {
    try {
      const result = await this.api.post<SkillPersistentResult>('/api/skills/persistent', { ...request, cwd: this.cwd });
      await this.refreshLibrary();
      return result;
    } catch (error) {
      this.toast('error', error instanceof Error ? error.message : String(error));
      return null;
    }
  }

  // ---------- runs ----------

  runFor(scopeId: string): RunState | null {
    return this.runs.find((run) => run.scopeId === scopeId) ?? null;
  }

  async stopRun(): Promise<void> {
    if (!this.scopeId) return;
    await this.api.post(`/api/scopes/${this.scopeId}/run/stop`, {});
    await this.refreshState();
  }

  // ---------- reviews ----------

  /** Shows one pull request in the PR Reviews tab: the way back from a review session to its PR. */
  openReview(id: string): void {
    this.reviewId = id;
    this.tab = 'reviews';
  }

  /**
   * The review session shown beside the diff in PR Reviews. It is the app's open session while it is there, so its
   * chat is the same one the Workspace tab shows; `place` is what the Workspace tab had open, to put back.
   */
  reviewChat = $state<{ scopeId: string; sessionId: string } | null>(null);
  #placeBeforeChat: { scopeId: string | null; sessionId: string | null; view: Tab; saved: string | null; draft: Store['draft'] } | null = null;

  openReviewChat(scopeId: string, sessionId: string): void {
    if (this.reviewChat?.sessionId === sessionId && this.sessionId === sessionId) return;
    this.#placeBeforeChat ??= {
      scopeId: this.scopeId, sessionId: this.sessionId, view: this.scopeView, draft: this.draft,
      saved: localStorage.getItem(`howlness.session.${scopeId}`),
    };
    this.reviewChat = { scopeId, sessionId };
    this.navEpoch++;
    this.#selectScopeId(scopeId, 'keep');
    void this.selectSession(sessionId);
  }

  /** The chat beside the diff closes: the Workspace tab gets back the session it had, unless another was opened since. */
  closeReviewChat(): void {
    const chat = this.reviewChat;
    const place = this.#placeBeforeChat;
    this.reviewChat = null;
    this.#placeBeforeChat = null;
    if (!chat || !place || this.sessionId !== chat.sessionId) return;
    // Reading a review here does not make it the session its workspace opens on.
    const key = `howlness.session.${chat.scopeId}`;
    if (place.saved) localStorage.setItem(key, place.saved);
    else localStorage.removeItem(key);
    this.navEpoch++;
    this.#selectScopeId(place.scopeId, 'keep');
    this.scopeView = place.view;
    if (place.sessionId) void this.selectSession(place.sessionId);
    else {
      this.sessionId = null;
      this.resetChat();
      this.draft = place.draft;
    }
  }

  /** Opens a review session in the Workspace tab like any other session, under the repository it belongs to. */
  openReviewSession(scopeId: string, sessionId: string): void {
    this.reviewChat = null;
    this.#placeBeforeChat = null;
    this.scopeView = 'sessions';
    this.navEpoch++;
    this.tab = 'workspace';
    this.#selectScopeId(scopeId);
    // The chat beside the diff selects its workspace without unfolding it, so the line above may change nothing.
    this.scopeRailSelection = 'expand';
    this.railReveal++;
    void this.selectSession(sessionId);
  }

  async loadReviews(): Promise<void> {
    this.reviews = await this.api.get<Review[]>('/api/reviews');
  }

  /** The "Review all with AI" groups, newest first (ADR-0065). */
  async loadReviewGroups(): Promise<void> {
    this.reviewGroups = await this.api.get<ReviewGroup[]>('/api/review-groups');
  }

  /** Reviews every open pull request of a Jira item, then compares them. A refusal because Jira could not be read comes back as an `ApiError` with code `criteria-missing`. */
  async startReviewGroup(key: string, options: { kind: 'single' | 'complex'; configuration?: ReviewConfiguration; withoutCriteria?: boolean; refreshCriteria?: boolean }): Promise<ReviewGroup> {
    const group = await this.api.post<ReviewGroup>('/api/review-groups', { key, ...options });
    await Promise.all([this.loadReviewGroups(), this.loadReviews(), this.refreshState()]);
    return group;
  }

  async stopReviewGroup(id: string): Promise<void> {
    await this.api.post(`/api/review-groups/${id}/stop`, {});
    await Promise.all([this.loadReviewGroups(), this.loadReviews()]);
  }

  async resumeReviewGroup(id: string): Promise<void> {
    await this.api.post(`/api/review-groups/${id}/resume`, {});
    await Promise.all([this.loadReviewGroups(), this.loadReviews()]);
  }

  async removeReviewGroup(id: string): Promise<void> {
    await this.api.del(`/api/review-groups/${id}`);
    await this.loadReviewGroups();
  }

  async addReview(input: { url?: string; number?: number; host?: string; repo?: string }): Promise<Review> {
    const review = await this.api.post<Review>('/api/reviews', input);
    await this.refreshState();
    await this.loadReviews();
    return review;
  }

  /** Finds the open pull requests of a Jira issue across the configured hosts and adds the new ones. */
  async addReviewsFromJira(jira: string): Promise<ReviewJiraImport> {
    const result = await this.api.post<ReviewJiraImport>('/api/reviews/jira', { jira });
    await this.refreshState();
    await this.loadReviews();
    return result;
  }

  /** Starts a review; with `focus` it looks again only at those findings and comments. */
  async startReview(
    reviewId: string,
    kind: 'single' | 'complex',
    focus?: { findings?: Array<{ id: string; runId?: string }>; drafts?: string[]; posted?: string[] },
    configuration?: ReviewConfiguration,
    options: { withoutCriteria?: boolean; refreshCriteria?: boolean } = {},
  ): Promise<void> {
    await this.api.post(`/api/reviews/${reviewId}/runs`, { kind, ...(focus ? { focus } : {}), ...(configuration ? { configuration } : {}), ...options });
    await this.loadReviews();
    await this.refreshState();
  }

  async stopReview(reviewId: string, runId: string): Promise<void> {
    await this.api.post(`/api/reviews/${reviewId}/runs/${runId}/stop`, {});
    await this.loadReviews();
  }

  async resumeReview(reviewId: string, runId: string): Promise<void> {
    await this.api.post(`/api/reviews/${reviewId}/runs/${runId}/resume`, {});
    await this.loadReviews();
  }

  async discardReviewRun(reviewId: string, runId: string): Promise<void> {
    await this.api.del(`/api/reviews/${reviewId}/runs/${runId}`);
    await this.loadReviews();
  }

  async reviewHead(reviewId: string): Promise<{ headSha: string | null; stale: number; from: string | null; reviewedSha: string | null }> {
    return this.api.get(`/api/reviews/${reviewId}/head`);
  }

  /** Polls the pull request: its head now and which findings and comments no longer match it. */
  async reviewFreshness(reviewId: string): Promise<ReviewFreshness> {
    return this.api.get(`/api/reviews/${reviewId}/freshness`);
  }

  /** Posts one comment to GitHub now, in the user's name. */
  async postReviewComment(reviewId: string, input: {
    path: string; line: number; startLine?: number | null; body: string; findingId?: string | null; runId?: string | null; draftId?: string | null; force?: boolean;
  }): Promise<PostedReviewComment> {
    const posted = await this.api.post<PostedReviewComment>(`/api/reviews/${reviewId}/comment`, input);
    if (input.draftId) this.drafts = this.drafts.filter((draft) => draft.id !== input.draftId);
    await this.loadReviews();
    return posted;
  }

  async loadReviewThreads(reviewId: string): Promise<{ viewer: string | null; threads: ReviewThread[] }> {
    return this.api.get(`/api/reviews/${reviewId}/threads`);
  }

  async markAddressed(reviewId: string, input: { postedId?: string; threadId?: number; status: AddressedStatus | null }): Promise<void> {
    await this.api.post(`/api/reviews/${reviewId}/addressed`, input);
    await this.loadReviews();
  }

  async checkAddressed(reviewId: string, input: { postedIds?: string[]; threadIds?: number[] } = {}): Promise<void> {
    await this.api.post(`/api/reviews/${reviewId}/checks`, input);
    await this.loadReviews();
  }

  async loadReviewDrafts(reviewId: string): Promise<void> {
    this.#setDrafts(reviewId, await this.api.get<ReviewCommentDraft[]>(`/api/reviews/${reviewId}/drafts`));
  }

  /** `drafts` belongs to the pull request on screen: an answer about another one (the user moved on) is not shown. */
  #setDrafts(reviewId: string, drafts: ReviewCommentDraft[]): void {
    if (this.reviewId === null || this.reviewId === reviewId) this.drafts = drafts;
  }

  async addDraft(reviewId: string, draft: {
    path: string; line: number; startLine?: number | null; body: string; findingId?: string | null; runId?: string | null;
    inReplyTo?: number | null; inReplyToNode?: string | null;
  }): Promise<ReviewCommentDraft[]> {
    const drafts = await this.api.post<ReviewCommentDraft[]>(`/api/reviews/${reviewId}/drafts`, draft);
    this.#setDrafts(reviewId, drafts);
    return drafts;
  }

  /** Publishes a reply to a GitHub thread now, outside any review. */
  async replyToThread(reviewId: string, commentId: number, body: string): Promise<void> {
    await this.api.post(`/api/reviews/${reviewId}/reply`, { commentId, body });
  }

  /**
   * Adds quotes to another session's composer without sending anything, keeping what is already drafted there.
   * Returns how many were added; the rest did not fit (MAX_QUOTES).
   */
  quoteInto(sessionId: string | null, scopeId: string | null, quotes: SentQuote[], limit = 4000): number {
    const draft = messageDraft(sessionId, scopeId);
    let added = 0;
    for (const quote of quotes) {
      const { text, ...extra } = messageQuote(quote);
      if (!text.trim()) continue;
      const next = withQuote(draft.quotes, text, limit, MAX_QUOTES, extra);
      if (!next) break;
      draft.quotes = next;
      added++;
    }
    return added;
  }

  async removeDraft(reviewId: string, draftId: string): Promise<void> {
    this.#setDrafts(reviewId, await this.api.del<ReviewCommentDraft[]>(`/api/reviews/${reviewId}/drafts/${draftId}`));
  }

  async updateReviewDraft(reviewId: string, draftId: string, body: string): Promise<void> {
    this.#setDrafts(reviewId, await this.api.post<ReviewCommentDraft[]>(`/api/reviews/${reviewId}/drafts/${draftId}`, { body }));
  }

  async saveReviewDraft(reviewId: string, body: string, force = false): Promise<void> {
    try {
      await this.api.post(`/api/reviews/${reviewId}/save-draft`, { body, force });
    } finally {
      await Promise.all([this.loadReviewDrafts(reviewId), this.loadReviews()]);
    }
  }

  async submitReview(reviewId: string, event: 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES', body: string, force = false): Promise<{ url?: string; inline: number; inReviewText: number }> {
    const result = await this.api.post<{ url?: string; inline: number; inReviewText: number }>(`/api/reviews/${reviewId}/submit`, { event, body, force });
    await Promise.all([this.loadReviewDrafts(reviewId), this.loadReviews()]);
    return result;
  }

  async loadFindings(reviewId: string, runId: string): Promise<Finding[]> {
    return this.api.get<Finding[]>(`/api/reviews/${reviewId}/runs/${runId}/findings`);
  }

  // ---------- toasts ----------

  toast(level: Toast['level'], text: string, action?: ToastAction): void {
    this.showToast({ level, text, action });
  }

  /** A message from a session: it names the session and, when the user is elsewhere, offers to go there. */
  #sessionToast(level: Toast['level'], text: string, sessionId: string): void {
    const target = store.session(sessionId) ?? this.session(sessionId);
    const here = store.tab === 'workspace' && store.sessionId === sessionId;
    const refusal = level === 'info' ? null : parseRefusalNotice(text);
    this.showToast({
      level,
      text,
      ...(refusal ? { title: refusal.title, detail: refusalDetail(refusal), key: `refusal:${sessionId}` } : {}),
      ...(target && !here ? { session: target.title } : {}),
      action: target && !here
        ? { label: 'Open session', run: () => { store.tab = 'workspace'; void store.openSessionFromCard(target.scopeId, target.id); } }
        : undefined,
    });
  }

  showToast(spec: Omit<Toast, 'id'>): void {
    // Only the app store's toasts are on screen.
    if (this.remote) return store.showToast(spec);
    const { text, action, key } = spec;
    // One event can be told twice, the second time with more around it: the fuller message replaces the other.
    if (this.toasts.some((toast) => toast.text !== text && toast.text.includes(text) && !action)) return;
    const id = ++this.#toastId;
    this.toasts = [
      ...this.toasts.filter((toast) => !(key && toast.key === key) && (toast.action || !text.includes(toast.text))),
      { ...spec, id },
    ];
    for (const gone of this.#toastTimers.keys()) if (!this.toasts.some((toast) => toast.id === gone)) this.#clearToastTimer(gone);
    // A message that can still be acted on stays long enough to read it and decide.
    this.#startToastTimer(id, spec.level === 'error' || action ? TOAST_LONG_MS : TOAST_SHORT_MS);
  }

  /** While the pointer or focus is on a toast it stays; it goes a few seconds after they leave. */
  holdToast(id: number, held: boolean): void {
    if (this.remote) return store.holdToast(id, held);
    if (!this.toasts.some((toast) => toast.id === id)) return;
    if (held) this.#clearToastTimer(id);
    else this.#startToastTimer(id, TOAST_AFTER_HOLD_MS);
  }

  dropToast(id: number): void {
    this.#clearToastTimer(id);
    this.toasts = this.toasts.filter((toast) => toast.id !== id);
  }

  #toastTimers = new Map<number, ReturnType<typeof setTimeout>>();

  #startToastTimer(id: number, ms: number): void {
    this.#clearToastTimer(id);
    this.#toastTimers.set(id, setTimeout(() => this.dropToast(id), ms));
  }

  #clearToastTimer(id: number): void {
    clearTimeout(this.#toastTimers.get(id));
    this.#toastTimers.delete(id);
  }
}

// One store per page even if the dev server serves this module under several URLs (see sharedInstance).
export const store = sharedInstance('store', () => new Store());

/**
 * The store a chat component works against: the shared session's own store when the component sits inside the
 * shared conversation pane, otherwise the local app store. Components call this at init, so reads stay reactive.
 */
export function chatStore(): Store {
  try {
    const holder = getContext<{ current: Store | null } | undefined>('chatStore');
    if (holder?.current) return holder.current;
  } catch {
    // Outside a component there is no context: use the app store.
  }
  return store;
}

const ORIGINS: ReadonlySet<string> = new Set<MessageOrigin>(['workspace-master', 'session', 'app', 'internal', 'review', 'resend', 'hook']);
/** The page's own id for a prompt, so the engine's row can take the place of the one drawn before it answered. */
function clientMessageId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/** The id of a session the composer is about to create; the engine accepts it and the rail adopts it by that id. */
function newSessionId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const value = Math.floor(Math.random() * 16);
    return (char === 'x' ? value : (value & 0x3) | 0x8).toString(16);
  });
}

/** `message.user` carries the origin as a plain string; only the known ones reach the transcript. */
function isOrigin(value: unknown): value is MessageOrigin {
  return typeof value === 'string' && ORIGINS.has(value);
}
