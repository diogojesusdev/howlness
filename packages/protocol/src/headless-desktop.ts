import type { Approval, ApprovalDecision, ChatPayload, SessionSummary } from './index.js';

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
  send(sessionId: string, text: string): Promise<void>;
  /** Answers a tool approval the shared server is waiting on (ApprovalCard's choices). */
  approve(sessionId: string, approvalId: string, decision: ApprovalDecision): Promise<void>;
  stop(): Promise<void>;
  onProgress(callback: (progress: DesktopHeadlessProgress) => void): () => void;
}
