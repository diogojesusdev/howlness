import type { Approval, ApprovalDecision, AttachmentRef, ChatPayload, SessionSummary } from './index.js';

/** What a shared turn carries besides its text. */
export interface HeadlessSendOptions {
  /** Files already uploaded to the shared server with `upload`. */
  attachments?: AttachmentRef[];
  quotes?: import('./refs.js').SentQuote[];
  /** The page's own id for the prompt, so the stored row replaces the one drawn ahead of it. */
  clientId?: string;
}

export interface DesktopHeadlessProgress {
  sessionId: string;
  /** `approval` carries the tool approval waiting on the connected client; `approval-resolved` clears it. */
  type: 'reply' | 'delegated' | 'tool' | 'approval' | 'approval-resolved';
  text: string;
  approval?: Approval;
  approvalId?: string;
  decision?: ApprovalDecision;
}

export interface DesktopHeadlessBridge {
  connect(url: string): Promise<SessionSummary[]>;
  sessions(): Promise<SessionSummary[]>;
  chat(sessionId: string): Promise<ChatPayload>;
  /** A chat-scoped engine API call (`/api/...`) forwarded to the shared server; local-only routes are refused there. */
  request<T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T>;
  create(backend: 'openrouter' | 'deepseek', title: string): Promise<SessionSummary>;
  /** Only the native folder picker can grant a folder. */
  folder(sessionId: string): Promise<string | null>;
  pickFolder(sessionId: string): Promise<string | null>;
  clearFolder(sessionId: string): Promise<void>;
  send(sessionId: string, text: string, options?: HeadlessSendOptions): Promise<void>;
  /** Stores a file on the shared server; with a session id it is numbered in that session. */
  upload(name: string, mime: string, bytes: Uint8Array, sessionId?: string | null): Promise<AttachmentRef>;
  /** A stored file as a `data:` URL, so the page can show it without the server's address. */
  attachment(id: string): Promise<string>;
  /** Answers a tool approval the shared server is waiting on (ApprovalCard's choices). */
  approve(sessionId: string, approvalId: string, decision: ApprovalDecision): Promise<void>;
  stop(): Promise<void>;
  onProgress(callback: (progress: DesktopHeadlessProgress) => void): () => void;
}
