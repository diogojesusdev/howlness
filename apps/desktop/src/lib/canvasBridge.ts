import type {
  ArtifactContent,
  ChatPayload,
  EngineEvent,
  RepoArtifact,
  Scope,
  SentQuote,
  SessionPlan,
  SessionSummary,
  TimelineItem,
} from '@howlness/protocol';
import { api } from './api';

export type CanvasTab =
  | 'sessions'
  | 'source'
  | 'artifacts'
  | 'terminal'
  | 'repoArtifacts'
  | 'notes'
  | 'memory'
  | 'cost'
  | 'capabilities'
  | 'settings'
  | 'reviews'
  | 'retro'
  | 'validate';

export interface CanvasStoreDeps {
  app: { scopes: Scope[]; sessions: SessionSummary[] } | null;
  scopeId: string | null;
  sessionId: string | null;
  activeSession: SessionSummary | null;
  artifactsScope: string | null;
  repoArtifacts: RepoArtifact[];
  picks: { presetId: string | null; model: string | null; thinking: string; mode: string };
  scopeView: CanvasTab;
  pendingFile: { path: string; from: number | null; to: number | null } | null;
  loadArtifacts(scopeId: string, force?: boolean): Promise<void>;
  readArtifact(scopeId: string, id: string): Promise<ArtifactContent>;
  saveArtifact(scopeId: string, id: string, content: string, etag: string, force?: boolean): Promise<ArtifactContent>;
  openArtifact(id: string): Promise<void>;
  createSession(payload: {
    prompt: string;
    title?: string;
    presetId?: string | null;
    model?: string | null;
    thinking?: string | null;
    worktree?: boolean;
    quotes?: string[];
  }): Promise<void>;
  sendMessage(text: string, attachments?: never[], quotes?: string[]): Promise<void>;
  expandQuotes(quotes: string[]): Promise<SentQuote[]>;
  refreshChat(): Promise<void>;
  openSession(scopeId: string, sessionId: string): Promise<void>;
  upsertSession(session: SessionSummary): void;
  prefillComposer(sessionId: string | null, text: string): void;
  addQuote(text: string, limit?: number): boolean;
  toast(level: 'info' | 'warn' | 'error', text: string): void;
  chooseChange?(scopeId: string, change: string): void;
}

export interface CanvasContext {
  scopeId: string;
  scopeLabel: string;
  artifactId: string;
  artifactTitle: string;
  sessionId: string | null;
  sessionTitle: string | null;
  sessionState: string | null;
  session: SessionSummary | null;
  sessions: SessionSummary[];
  artifacts: RepoArtifact[];
}

export interface CanvasRequestMessage {
  __howlness: 'canvas';
  id: number;
  action: string;
  params?: Record<string, unknown>;
}

export interface CanvasResponseMessage {
  __howlness: 'host';
  type: 'response';
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface CanvasChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  at: string;
}

const VALID_TABS = new Set<CanvasTab>([
  'sessions',
  'source',
  'artifacts',
  'terminal',
  'repoArtifacts',
  'notes',
  'memory',
  'cost',
  'capabilities',
  'settings',
  'reviews',
  'retro',
  'validate',
]);

export function isCanvasRequest(data: unknown): data is CanvasRequestMessage {
  if (!data || typeof data !== 'object') return false;
  const msg = data as Partial<CanvasRequestMessage>;
  return msg.__howlness === 'canvas' && typeof msg.id === 'number' && typeof msg.action === 'string';
}

/** Extracts simplified user/assistant messages from a session's timeline items. */
export function extractChatMessages(timeline: TimelineItem[]): CanvasChatMessage[] {
  const out: CanvasChatMessage[] = [];
  for (const item of timeline) {
    if (item.kind === 'user' || item.kind === 'assistant') {
      out.push({
        id: item.id,
        role: item.kind,
        text: item.text,
        at: item.at,
      });
    }
  }
  return out;
}

/**
 * Checks whether an EngineEvent belongs to the canvas's workspace (`scopeId`)
 * or one of its sessions (`sessionIds`).
 */
export function isScopeEvent(event: EngineEvent, scopeId: string, sessionIds: ReadonlySet<string>): boolean {
  if ('scopeId' in event && typeof event.scopeId === 'string' && event.scopeId) {
    return event.scopeId === scopeId;
  }
  if (event.sessionId && sessionIds.has(event.sessionId)) {
    return true;
  }
  return false;
}

/**
 * Confines raw `howlness.api(path)` calls from a canvas strictly to the current
 * workspace (`/api/scopes/<scopeId>...`) or sessions belonging to that workspace
 * (`/api/sessions/<sessionId>...`).
 */
export function isAllowedCanvasApiPath(rawPath: string, scopeId: string, sessionIds: ReadonlySet<string>): boolean {
  const clean = String(rawPath ?? '').trim();
  if (!clean.startsWith('/api/') || clean.includes('..')) return false;
  const pathname = clean.split('?')[0] ?? '';
  const scopePrefix = `/api/scopes/${encodeURIComponent(scopeId)}`;
  if (pathname === scopePrefix || pathname.startsWith(`${scopePrefix}/`)) {
    return true;
  }
  const sessMatch = /^\/api\/sessions\/([^/]+)(?:\/.*)?$/.exec(pathname);
  if (sessMatch) {
    try {
      const id = decodeURIComponent(sessMatch[1]!);
      return sessionIds.has(id);
    } catch {
      return false;
    }
  }
  return false;
}

/** Builds the live context snapshot sent to the HTML canvas iframe. */
export function buildCanvasContext(host: CanvasStoreDeps, scopeId: string, artifact: RepoArtifact): CanvasContext {
  const allSessions = (host.app?.sessions ?? []).filter((s) => s.scopeId === scopeId && !s.archivedAt);
  const activeId = host.scopeId === scopeId && host.sessionId
    ? host.sessionId
    : artifact.sessionId && allSessions.some((s) => s.id === artifact.sessionId)
      ? artifact.sessionId
      : allSessions[0]?.id ?? null;
  const session = activeId ? allSessions.find((s) => s.id === activeId) ?? null : null;
  const scope = host.app?.scopes.find((s) => s.id === scopeId) ?? null;
  const artifacts = host.artifactsScope === scopeId ? host.repoArtifacts : [];
  return {
    scopeId,
    scopeLabel: scope?.label ?? scopeId,
    artifactId: artifact.id,
    artifactTitle: artifact.title,
    sessionId: session?.id ?? activeId,
    sessionTitle: session?.title ?? null,
    sessionState: session?.state ?? null,
    session,
    sessions: allSessions,
    artifacts,
  };
}

function resolveTargetSessionId(host: CanvasStoreDeps, scopeId: string, artifact: RepoArtifact, requested?: unknown): string | null {
  const scopeSessions = (host.app?.sessions ?? []).filter((s) => s.scopeId === scopeId);
  if (typeof requested === 'string' && requested.trim()) {
    const clean = requested.trim().replace(/^howlness:(?:\/\/)?session\//, '');
    if (scopeSessions.some((s) => s.id === clean)) return clean;
    throw new Error(`Session "${clean}" was not found in this workspace.`);
  }
  if (host.scopeId === scopeId && host.sessionId && scopeSessions.some((s) => s.id === host.sessionId)) {
    return host.sessionId;
  }
  if (artifact.sessionId && scopeSessions.some((s) => s.id === artifact.sessionId)) {
    return artifact.sessionId;
  }
  return scopeSessions.find((s) => !s.archivedAt)?.id ?? null;
}

export async function executeCanvasAction(
  host: CanvasStoreDeps,
  scopeId: string,
  artifact: RepoArtifact,
  action: string,
  params: Record<string, unknown> = {},
): Promise<unknown> {
  switch (action) {
    case 'init':
    case 'getContext':
    case 'getWorkspace':
    case 'getScope': {
      if (host.artifactsScope !== scopeId) await host.loadArtifacts(scopeId);
      return buildCanvasContext(host, scopeId, artifact);
    }

    case 'listSessions': {
      const includeArchived = params.includeArchived === true;
      return (host.app?.sessions ?? []).filter(
        (s) => s.scopeId === scopeId && (includeArchived || !s.archivedAt),
      );
    }

    case 'getSession':
    case 'getHistory': {
      const targetId = resolveTargetSessionId(host, scopeId, artifact, params.sessionId);
      if (!targetId) {
        return { session: null, timeline: [], items: [], messages: [], plan: { goal: null, todos: [] }, queued: [], queue: [] };
      }
      const chat = await api.get<ChatPayload>(`/api/sessions/${encodeURIComponent(targetId)}/chat`);
      const items = Array.isArray(chat.items) ? chat.items : [];
      const limit = typeof params.limit === 'number' && params.limit > 0 ? Math.floor(params.limit) : 0;
      const timeline = limit > 0 ? items.slice(-limit) : items;
      const session = (host.app?.sessions ?? []).find((s) => s.id === targetId) ?? null;
      const plan: SessionPlan = chat.plan ?? { goal: null, todos: [] };
      const queue = chat.queue ?? [];
      return {
        session,
        timeline,
        items: timeline,
        messages: extractChatMessages(timeline),
        plan,
        queued: queue,
        queue,
        metrics: chat.metrics,
        questions: chat.questions ?? [],
        approvals: chat.approvals ?? [],
        subagents: chat.subagents ?? [],
      };
    }

    case 'sendPrompt':
    case 'prompt': {
      const text = typeof params.text === 'string' ? params.text.trim() : '';
      if (!text) throw new Error('Prompt text cannot be empty.');
      const mode = params.mode === 'now' || params.mode === 'steer' ? params.mode : 'queue';
      const quotes = Array.isArray(params.quotes)
        ? params.quotes.filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
        : [];
      const targetId = resolveTargetSessionId(host, scopeId, artifact, params.sessionId);

      if (!targetId) {
        await host.createSession({ prompt: text, quotes });
        return { ok: true, sessionId: host.sessionId, mode: 'created' };
      }

      if (targetId === host.sessionId && mode === 'queue') {
        await host.sendMessage(text, [], quotes);
      } else {
        await api.post(`/api/sessions/${encodeURIComponent(targetId)}/message`, {
          text,
          mode,
          quotes: quotes.length ? await host.expandQuotes(quotes) : undefined,
        });
        if (targetId === host.sessionId) await host.refreshChat();
      }
      if (params.open === true && host.sessionId !== targetId) {
        await host.openSession(scopeId, targetId);
      }
      return { ok: true, sessionId: targetId, mode };
    }

    case 'sendState': {
      const prompt = typeof params.prompt === 'string' && params.prompt.trim()
        ? params.prompt.trim()
        : `Updated state from canvas "${artifact.title}":`;
      const json = JSON.stringify(params.data ?? null, null, 2);
      const text = `${prompt}\n\`\`\`json\n${json}\n\`\`\``;
      return executeCanvasAction(host, scopeId, artifact, 'sendPrompt', {
        ...params,
        text,
      });
    }

    case 'startSession': {
      const prompt = typeof params.prompt === 'string' ? params.prompt.trim() : '';
      if (!prompt) throw new Error('startSession requires a prompt.');
      const title = typeof params.title === 'string' && params.title.trim() ? params.title.trim() : undefined;
      const presetId = typeof params.presetId === 'string' && params.presetId.trim() ? params.presetId.trim() : undefined;
      const model = typeof params.model === 'string' && params.model.trim() ? params.model.trim() : undefined;
      const thinking = typeof params.thinking === 'string' && params.thinking.trim() ? params.thinking.trim() : undefined;
      const worktree = typeof params.worktree === 'boolean' ? params.worktree : undefined;
      if (params.open !== false && host.scopeId === scopeId) {
        await host.createSession({ prompt, title, presetId, model, thinking, worktree });
        return { session: host.activeSession };
      }
      const session = await api.post<SessionSummary>(`/api/scopes/${encodeURIComponent(scopeId)}/sessions`, {
        prompt,
        title,
        presetId: presetId ?? host.picks.presetId,
        model: model ?? host.picks.model,
        thinking: thinking ?? host.picks.thinking,
        mode: typeof params.mode === 'string' ? params.mode : host.picks.mode,
        worktree,
      });
      host.upsertSession(session);
      if (params.open === true) await host.openSession(scopeId, session.id);
      return { session };
    }

    case 'openSession': {
      const targetId = resolveTargetSessionId(host, scopeId, artifact, params.sessionId);
      if (!targetId) throw new Error('No session to open.');
      await host.openSession(scopeId, targetId);
      return { ok: true, sessionId: targetId };
    }

    case 'stopSession': {
      const targetId = resolveTargetSessionId(host, scopeId, artifact, params.sessionId);
      if (!targetId) throw new Error('No session to stop.');
      await api.post(`/api/sessions/${encodeURIComponent(targetId)}/abort`, {});
      return { ok: true, sessionId: targetId };
    }

    case 'fillComposer': {
      const text = typeof params.text === 'string' ? params.text : '';
      const targetId = resolveTargetSessionId(host, scopeId, artifact, params.sessionId);
      host.prefillComposer(targetId, text);
      return { ok: true, sessionId: targetId, text };
    }

    case 'addQuote': {
      const text = typeof params.text === 'string' ? params.text.trim() : '';
      if (!text) return { ok: false };
      const added = host.addQuote(text, 5000);
      if (added) host.toast('info', 'Added to message quotes');
      return { ok: added };
    }

    case 'listArtifacts': {
      if (host.artifactsScope !== scopeId) await host.loadArtifacts(scopeId);
      return host.repoArtifacts;
    }

    case 'readArtifact': {
      const id = typeof params.id === 'string' && params.id.trim()
        ? params.id.trim().replace(/^howlness:artifact\//, '')
        : artifact.id;
      return host.readArtifact(scopeId, id);
    }

    case 'saveArtifact': {
      const content = typeof params.content === 'string' ? params.content : '';
      const id = typeof params.id === 'string' && params.id.trim()
        ? params.id.trim().replace(/^howlness:artifact\//, '')
        : artifact.id;
      const current = await host.readArtifact(scopeId, id);
      const saved: ArtifactContent = await host.saveArtifact(scopeId, id, content, current.etag ?? '', true);
      return saved;
    }

    case 'openArtifact': {
      const id = typeof params.id === 'string' ? params.id.trim().replace(/^howlness:artifact\//, '') : '';
      if (!id) throw new Error('openArtifact requires an artifact id.');
      await host.openArtifact(id);
      return { ok: true, id };
    }

    case 'navigate': {
      if (typeof params.sessionId === 'string' && params.sessionId.trim()) {
        const targetId = resolveTargetSessionId(host, scopeId, artifact, params.sessionId);
        if (targetId) await host.openSession(scopeId, targetId);
      }
      if (typeof params.change === 'string' && params.change.trim()) {
        host.chooseChange?.(scopeId, params.change.trim());
      }
      if (typeof params.file === 'string' && params.file.trim()) {
        host.pendingFile = { path: params.file.trim(), from: null, to: null };
        host.scopeView = 'source';
      } else if (typeof params.view === 'string' && VALID_TABS.has(params.view as CanvasTab)) {
        host.scopeView = params.view as CanvasTab;
      }
      return { ok: true };
    }

    case 'toast': {
      const message = typeof params.message === 'string' ? params.message.trim() : '';
      const kind = params.kind === 'warn' || params.kind === 'error' ? params.kind : 'info';
      if (message) host.toast(kind, message);
      return { ok: true };
    }

    case 'api': {
      const rawPath = typeof params.path === 'string' ? params.path.trim() : '';
      const sessionIds = new Set((host.app?.sessions ?? []).filter((s) => s.scopeId === scopeId).map((s) => s.id));
      if (!isAllowedCanvasApiPath(rawPath, scopeId, sessionIds)) {
        throw new Error(`Canvas API access is confined to workspace ${scopeId} and its sessions.`);
      }
      const method = typeof params.method === 'string' ? params.method.toUpperCase() : 'GET';
      if (method === 'GET') return api.get(rawPath);
      if (method === 'POST') return api.post(rawPath, params.body ?? {});
      if (method === 'PUT') return api.put(rawPath, params.body ?? {});
      if (method === 'DELETE') return api.del(rawPath);
      throw new Error(`Unsupported HTTP method: ${method}`);
    }

    default:
      throw new Error(`Unknown canvas action: ${action}`);
  }
}

export async function handleCanvasMessage(
  host: CanvasStoreDeps,
  scopeId: string,
  artifact: RepoArtifact,
  msg: CanvasRequestMessage,
): Promise<CanvasResponseMessage> {
  try {
    const result = await executeCanvasAction(host, scopeId, artifact, msg.action, msg.params ?? {});
    return { __howlness: 'host', type: 'response', id: msg.id, ok: true, result };
  } catch (error) {
    return {
      __howlness: 'host',
      type: 'response',
      id: msg.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
