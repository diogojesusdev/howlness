import { isSlowRead, SlowReads } from './slowReads';
import type { AttachmentRef } from '@howlness/protocol';
import { engineInfo } from './boot';

/** An answer the engine refused, with the status and, when it gave one, the machine-readable `code` and `details`. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null = null, readonly details?: unknown) {
    super(message);
    this.name = 'ApiError';
  }
}

export class ApiClient {
  base = '';
  token = '';
  ready = false;
  #reads = new Map<string, { promise: Promise<unknown>; expires: number }>();
  #slow = new SlowReads();

  async init(): Promise<void> {
    if (this.ready) this.invalidateReads();
    const info = await engineInfo();
    this.base = `http://127.0.0.1:${info.port}`;
    this.token = info.token;
    this.ready = true;
  }

  get wsUrl(): string {
    const url = new URL(this.base);
    url.protocol = 'ws:';
    return `${url.toString().replace(/\/$/, '')}/events`;
  }

  request<T>(method: string, path: string, body?: unknown): Promise<T> {
    return method === 'GET' && isSlowRead(path) ? this.#slow.read(path, () => this.#send<T>(method, path)) : this.#send<T>(method, path, body);
  }

  async #send<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!this.ready) await this.init();
    const response = await fetch(`${this.base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!response.ok) {
      const body = data && typeof data === 'object' ? data as { error?: unknown; code?: unknown; details?: unknown } : null;
      const message = body && 'error' in body ? String(body.error) : `${response.status} ${response.statusText}`;
      throw new ApiError(message, response.status, typeof body?.code === 'string' ? body.code : null, body?.details);
    }
    return data as T;
  }

  get<T>(path: string): Promise<T> {
    this.invalidateReads(path);
    return this.request<T>('GET', path);
  }

  /** Navigation reuses recent reads and shares work already in flight. Each caller owns its result. */
  cachedGet<T>(path: string, ttlMs = 30_000): Promise<T> {
    const now = Date.now();
    for (const [key, entry] of this.#reads) {
      if (entry.expires <= now) this.#reads.delete(key);
    }
    let entry = this.#reads.get(path);
    if (!entry) {
      const next = { promise: this.request<unknown>('GET', path), expires: Infinity };
      next.promise = next.promise.then((data) => {
        next.expires = Date.now() + ttlMs;
        return data;
      }, (error) => {
        if (this.#reads.get(path) === next) this.#reads.delete(path);
        throw error;
      });
      this.#reads.set(path, next);
      entry = next;
    }
    return entry.promise.then((data) => structuredClone(data) as T);
  }

  invalidateReads(prefix = ''): void {
    for (const path of this.#reads.keys()) {
      if (path.startsWith(prefix)) this.#reads.delete(path);
    }
  }

  async #write<T>(method: string, path: string, body?: unknown): Promise<T> {
    this.invalidateReads();
    try {
      return await this.request<T>(method, path, body);
    } finally {
      // Reads started during the write may still describe the old tree.
      this.invalidateReads();
    }
  }

  post<T>(path: string, body: unknown = {}): Promise<T> {
    return this.#write<T>('POST', path, body);
  }

  put<T>(path: string, body: unknown = {}): Promise<T> {
    return this.#write<T>('PUT', path, body);
  }

  del<T>(path: string, body?: unknown): Promise<T> {
    return this.#write<T>('DELETE', path, body);
  }

  /**
   * Run a command in a scope folder, calling `onChunk` with output as it arrives.
   * Aborting `signal` closes the request, which kills the command's process tree.
   */
  async runScopeCommand(scopeId: string, command: string, onChunk: (text: string) => void, signal?: AbortSignal): Promise<void> {
    if (!this.ready) await this.init();
    const response = await fetch(`${this.base}/api/scopes/${scopeId}/exec`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ command }),
      signal,
    });
    if (!response.ok) {
      const text = await response.text();
      let message = `${response.status} ${response.statusText}`;
      try {
        const data = JSON.parse(text) as { error?: unknown };
        if (data && typeof data.error === 'string') message = data.error;
      } catch {
        // not JSON: keep the status text
      }
      throw new Error(message);
    }
    if (!response.body) return;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) onChunk(decoder.decode(value, { stream: true }));
    }
    onChunk(decoder.decode());
  }

  /** Uploads a file; with a session id the engine numbers it in that session (#1, #2, …). */
  async upload(file: File, sessionId?: string | null): Promise<AttachmentRef> {
    const info = await engineInfo();
    const response = await fetch(`http://127.0.0.1:${info.port}/api/attachments${sessionId ? `?session=${encodeURIComponent(sessionId)}` : ''}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': file.type || 'application/octet-stream',
        'x-filename': encodeURIComponent(file.name),
      },
      body: file,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error ?? 'upload failed');
    return data as AttachmentRef;
  }

  artifactRawUrl(scopeId: string, artifactId: string): string {
    return `${this.base}/api/scopes/${scopeId}/artifacts/${artifactId}/raw?token=${encodeURIComponent(this.token)}`;
  }

  /** A picture on this machine that markdown names by path. */
  imageFileUrl(path: string, sessionId: string | null, scopeId: string | null): string {
    const query = new URLSearchParams({ path, session: sessionId ?? '', scope: scopeId ?? '', token: this.token });
    return `${this.base}/api/images?${query}`;
  }

  attachmentUrl(id: string): string {
    return `${this.base}/api/attachments/${id}/raw?token=${encodeURIComponent(this.token)}`;
  }
}

export const api = new ApiClient();
