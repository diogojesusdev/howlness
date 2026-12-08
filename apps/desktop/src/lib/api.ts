import type { AttachmentRef } from '@howlness/protocol';
import { engineInfo } from './boot';

export class ApiClient {
  base = '';
  token = '';
  ready = false;

  async init(): Promise<void> {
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

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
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
      const message = data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : `${response.status} ${response.statusText}`;
      throw new Error(message);
    }
    return data as T;
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }

  post<T>(path: string, body: unknown = {}): Promise<T> {
    return this.request<T>('POST', path, body);
  }

  put<T>(path: string, body: unknown = {}): Promise<T> {
    return this.request<T>('PUT', path, body);
  }

  del<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('DELETE', path, body);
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

  async upload(file: File): Promise<AttachmentRef> {
    const info = await engineInfo();
    const response = await fetch(`http://127.0.0.1:${info.port}/api/attachments`, {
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

  attachmentUrl(id: string): string {
    return `${this.base}/api/attachments/${id}/raw?token=${encodeURIComponent(this.token)}`;
  }
}

export const api = new ApiClient();
