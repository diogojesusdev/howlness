import type { ChatPayload, SessionSummary } from './index.js';

export interface DesktopHeadlessProgress {
  sessionId: string;
  type: 'reply' | 'delegated' | 'tool';
  text: string;
}

export interface DesktopHeadlessBridge {
  connect(url: string): Promise<SessionSummary[]>;
  sessions(): Promise<SessionSummary[]>;
  chat(sessionId: string): Promise<ChatPayload>;
  create(backend: 'openrouter' | 'deepseek', title: string): Promise<SessionSummary>;
  /** Only the native folder picker can grant a folder. */
  folder(sessionId: string): Promise<string | null>;
  pickFolder(sessionId: string): Promise<string | null>;
  clearFolder(sessionId: string): Promise<void>;
  send(sessionId: string, text: string): Promise<void>;
  stop(): Promise<void>;
  onProgress(callback: (progress: DesktopHeadlessProgress) => void): () => void;
}
