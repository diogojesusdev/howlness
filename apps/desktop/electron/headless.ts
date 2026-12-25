import { randomBytes } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Approval, ApprovalDecision, AttachmentRef, ChatPayload, DesktopHeadlessProgress, HeadlessSendOptions, SessionSummary } from '@howlness/protocol';
import { executePcTool, PC_TOOLS, type ToolApproval } from './headless-tools.js';

interface Hooks {
  approve(request: ToolApproval): Promise<boolean>;
  progress(event: DesktopHeadlessProgress): void;
}
interface Status { protocol: number; bootId: string }
interface TurnPoll {
  events: Array<{
    seq: number;
    type: string;
    text?: string;
    title?: string;
    reason?: string;
    error?: string;
    approval?: Approval;
    approvalId?: string;
    decision?: ApprovalDecision;
  }>;
  calls: Array<{ id: string; name: string; args: Record<string, unknown> }>;
}
class HeadlessHttpError extends Error {}
const MAX_ATTACHMENT = 25 * 1024 * 1024;
/** Files travel slower than chat calls. */
const TRANSFER_TIMEOUT_MS = 120_000;

export function headlessUrl(value: unknown): URL {
  if (typeof value !== 'string') throw new Error('Enter the HTTPS address of your Howlness server.');
  const url = URL.parse(value.trim());
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Enter the HTTPS address of your Howlness server.');
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + '/';
  return url;
}

function sessionId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) {
    throw new Error('Invalid shared session.');
  }
  return value;
}

export class DesktopHeadless {
  #url: URL | null = null;
  #folders = new Map<string, string>();
  #active: AbortController | null = null;

  constructor(private readonly hooks: Hooks, private readonly transport: typeof fetch = fetch) {}

  async connect(value: unknown): Promise<SessionSummary[]> {
    if (this.#active) throw new Error('Stop the shared turn before changing server.');
    const url = headlessUrl(value);
    const status = await this.#request<Status>(url, 'status');
    this.#checkStatus(status);
    const { sessions } = await this.#request<{ sessions: SessionSummary[] }>(url, 'sessions');
    if (this.#active) throw new Error('Stop the shared turn before changing server.');
    if (this.#url?.href !== url.href) this.#folders.clear();
    this.#url = url;
    return sessions;
  }

  async sessions(): Promise<SessionSummary[]> {
    return (await this.#request<{ sessions: SessionSummary[] }>(this.#server(), 'sessions')).sessions;
  }

  chat(id: unknown): Promise<ChatPayload> {
    return this.#request<ChatPayload>(this.#server(), `sessions/${sessionId(id)}/chat`);
  }

  /** Forwards a chat-scoped `/api/...` call to the shared server's mirrored routes (never tokens or settings). */
  async request(method: unknown, pathValue: unknown, body?: unknown): Promise<unknown> {
    if (method !== 'GET' && method !== 'POST' && method !== 'PUT' && method !== 'DELETE') {
      throw new HeadlessHttpError('Invalid shared request.');
    }
    if (typeof pathValue !== 'string' || !pathValue.startsWith('/api/') || pathValue.length > 2000 || pathValue.includes('..')) {
      throw new HeadlessHttpError('Invalid shared request.');
    }
    const server = this.#server();
    const route = pathValue.slice(1);
    // Checked on the resolved URL too: an encoded `..` must not climb out of the mirrored routes.
    if (!new URL(`v1/${route}`, server).pathname.startsWith(new URL('v1/api/', server).pathname)) {
      throw new HeadlessHttpError('Invalid shared request.');
    }
    return this.#request(server, route, body, undefined, method);
  }

  async upload(name: unknown, mime: unknown, bytes: unknown, session: unknown): Promise<AttachmentRef> {
    if (typeof name !== 'string' || !name || name.length > 500 || typeof mime !== 'string' || !(bytes instanceof Uint8Array)) {
      throw new Error('Invalid shared attachment.');
    }
    if (bytes.byteLength > MAX_ATTACHMENT) throw new Error('Attachment is larger than 25 MB.');
    const query = session ? `?session=${sessionId(session)}` : '';
    const response = await this.transport(new URL(`v1/api/attachments${query}`, this.#server()), {
      redirect: 'error',
      signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
      method: 'POST',
      headers: { 'content-type': mime || 'application/octet-stream', 'x-filename': encodeURIComponent(name) },
      body: new Uint8Array(bytes),
    });
    const result = await response.json().catch(() => {
      throw new HeadlessHttpError(`The shared server returned HTTP ${response.status} without a Howlness response.`);
    });
    if (!response.ok) throw new HeadlessHttpError(result.error || `The shared server returned HTTP ${response.status}.`);
    return result as AttachmentRef;
  }

  async attachment(value: unknown): Promise<string> {
    if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(value)) throw new Error('Invalid shared attachment.');
    const response = await this.transport(new URL(`v1/api/attachments/${value}/raw`, this.#server()), {
      redirect: 'error', signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS),
    });
    if (!response.ok) throw new HeadlessHttpError(`The shared server returned HTTP ${response.status}.`);
    const type = response.headers.get('content-type') || 'application/octet-stream';
    return `data:${type};base64,${Buffer.from(await response.arrayBuffer()).toString('base64')}`;
  }

  async create(backend: unknown, title: unknown): Promise<SessionSummary> {
    if (backend !== 'openrouter' && backend !== 'deepseek') throw new Error('Choose OpenRouter or DeepSeek.');
    const { session } = await this.#request<{ session: SessionSummary }>(this.#server(), 'sessions', {
      backend, title: typeof title === 'string' ? title.trim().slice(0, 100) : '',
    });
    return session;
  }

  folder(id: unknown): string | null {
    return this.#folders.get(sessionId(id)) ?? null;
  }

  async grantFolder(id: unknown, picked: string): Promise<string> {
    const server = this.#server();
    const key = sessionId(id);
    const folder = await realpath(picked);
    if (this.#url !== server || this.#active) throw new Error('Try choosing the folder again after the turn finishes.');
    this.#folders.set(key, folder);
    return folder;
  }

  clearFolder(id: unknown): void {
    if (this.#active) throw new Error('Stop the shared turn before removing its folder.');
    this.#folders.delete(sessionId(id));
  }

  async approve(value: unknown, approvalId: unknown, decision: unknown): Promise<void> {
    const id = sessionId(value);
    if (typeof approvalId !== 'string' || !approvalId) throw new Error('Invalid shared approval.');
    if (decision !== 'allow_once' && decision !== 'allow_session' && decision !== 'allow_always' && decision !== 'deny') {
      throw new Error('Choose an approval and allow once, allow session, allow always or deny.');
    }
    await this.#request(this.#server(), `sessions/${id}/approval`, { approvalId, decision });
  }

  stop(): void {
    this.#active?.abort();
  }

  async send(value: unknown, text: unknown, options?: unknown): Promise<void> {
    const id = sessionId(value);
    const { attachments, quotes, clientId } = (options ?? {}) as HeadlessSendOptions;
    if (typeof text !== 'string' || (!text.trim() && !attachments?.length) || text.length > 100_000) {
      throw new Error('Enter a shared message up to 100,000 characters.');
    }
    if (this.#active) throw new Error('This PC already has an active shared turn.');
    const url = this.#server();
    const controller = new AbortController();
    const { signal } = controller;
    this.#active = controller;
    const lease = randomBytes(32).toString('hex');
    const folder = this.#folders.get(id) ?? null;
    let submitted = false;
    try {
      const status = await this.#retry(() => this.#request<Status>(url, 'status', undefined, signal), signal);
      this.#checkStatus(status);
      submitted = true;
      await this.#retry(() => this.#request(url, `sessions/${id}/turns`, {
        id: lease, bootId: status.bootId, text, profile: 'desktop',
        tools: folder ? PC_TOOLS : [],
        ...(attachments?.length ? { attachments } : {}),
        ...(quotes?.length ? { quotes } : {}),
        ...(clientId ? { clientId } : {}),
      }, signal), signal);
      let after = 0;
      while (!signal.aborted) {
        const poll = await this.#retry(() => this.#request<TurnPoll>(url, 'turn', { id: lease, after }, signal), signal);
        for (const event of poll.events) {
          after = event.seq;
          if (event.type === 'reply' && event.text?.trim()) {
            this.hooks.progress({ sessionId: id, type: 'reply', text: event.text });
          }
          if (event.type === 'delegated') {
            this.hooks.progress({ sessionId: id, type: 'delegated', text: event.title || 'a related session' });
          }
          if (event.type === 'approval.asked' && event.approval) {
            this.hooks.progress({ sessionId: id, type: 'approval', text: event.approval.toolName, approval: event.approval });
          }
          if (event.type === 'approval.resolved' && event.approvalId) {
            this.hooks.progress({
              sessionId: id, type: 'approval-resolved', text: event.decision || '',
              approvalId: event.approvalId, ...(event.decision ? { decision: event.decision } : {}),
            });
          }
          if (event.type === 'done') {
            if (event.reason === 'error') throw new Error(event.error || 'The shared turn failed.');
            return;
          }
        }
        for (const call of poll.calls) {
          const key = { id: lease, callId: call.id };
          let claimed: { claimed: boolean };
          try {
            claimed = await this.#request(url, 'turn/claim', key, signal);
          } catch (error) {
            if (signal.aborted || error instanceof HeadlessHttpError) throw error;
            // A lost claim acknowledgement is never permission to execute.
            await this.#retry(() => this.#request(url, 'turn/result', {
              ...key, result: { ok: false, text: 'The PC did not receive the claim acknowledgement and did not execute the call.' },
            }, signal), signal);
            continue;
          }
          if (!claimed.claimed) continue;
          this.hooks.progress({ sessionId: id, type: 'tool', text: call.name });
          const result = await executePcTool(folder, call.name, call.args, this.hooks.approve, signal);
          await this.#retry(() => this.#request(url, 'turn/result', { ...key, result }, signal), signal);
        }
        await sleep(400, undefined, { signal });
      }
    } catch (error) {
      if (!signal.aborted) throw error;
    } finally {
      if (signal.aborted && submitted) {
        await this.#request(url, 'turn/cancel', { id: lease }, AbortSignal.timeout(1500)).catch(() => undefined);
      }
      this.#active = null;
    }
  }

  #server(): URL {
    if (!this.#url) throw new Error('Connect to your shared Howlness server first.');
    return this.#url;
  }

  #checkStatus(status: Status): void {
    if (status.protocol !== 1 || typeof status.bootId !== 'string') {
      throw new Error('This server uses an incompatible Howlness protocol.');
    }
  }

  async #retry<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await operation();
      } catch (error) {
        if (error instanceof HeadlessHttpError || signal.aborted || attempt === 5) throw error;
        await sleep(attempt * 750, undefined, { signal });
      }
    }
  }

  async #request<T>(base: URL, route: string, body?: unknown, signal?: AbortSignal, method?: string): Promise<T> {
    const timeout = AbortSignal.timeout(10_000);
    const verb = method ?? (body === undefined ? 'GET' : 'POST');
    const response = await this.transport(new URL(`v1/${route}`, base), {
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      method: verb,
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    if ([502, 503, 504].includes(response.status)) throw new Error('The shared server is temporarily unreachable.');
    const result = await response.json().catch(() => {
      throw new HeadlessHttpError(`The shared server returned HTTP ${response.status} without a Howlness response.`);
    });
    if (!response.ok) throw new HeadlessHttpError(result.error || `The shared server returned HTTP ${response.status}.`);
    return result as T;
  }
}
