import type { AttachmentRef, DesktopHeadlessBridge, HeadlessSendOptions } from '@howlness/protocol';
import { ApiClient } from './api';
import { desktop } from './boot';
import { headlessError, sharedConnection } from './sharedConnection.svelte';
import { Store } from './store.svelte';

/**
 * The page's shared-session store talks to the shared server through the shell's headless bridge (so the page never
 * needs the server's address or a token), and mirrors the same engine API the local store uses. Sends travel as a
 * claimed headless turn so the shared session can still reach this PC's folder and tools.
 */
class SharedApi extends ApiClient {
  override ready = true;
  override base = 'shared://';
  override token = '';

  override async init(): Promise<void> {
    this.ready = true;
  }

  /** Shared files fetched so far, as data URLs; reading one that is missing fetches it and redraws. */
  #files = $state<Record<string, string>>({});
  #loading = new Set<string>();

  override async upload(file: File, sessionId?: string | null): Promise<AttachmentRef> {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return shared().upload(file.name, file.type, bytes, sessionId);
  }

  override attachmentUrl(id: string): string {
    const known = this.#files[id];
    if (!known && !this.#loading.has(id)) {
      this.#loading.add(id);
      // A failed fetch leaves the picture empty until the pane is opened again; it is not retried in a loop.
      void shared().attachment(id).then((url) => { this.#files[id] = url; }).catch(() => undefined);
    }
    return known ?? '';
  }

  override async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!path.startsWith('/api/')) throw new Error('Invalid shared request.');
    const bridge = shared();
    const message = /^\/api\/sessions\/([^/]+)\/message$/.exec(path);
    if (method === 'POST' && message && !sharedConnection.running) {
      const id = decodeURIComponent(message[1]!);
      const { text = '', attachments, quotes, clientId } = (body ?? {}) as { text?: string } & HeadlessSendOptions;
      sharedConnection.running = true;
      sharedConnection.error = '';
      void bridge.send(id, text, { attachments, quotes, clientId }).catch((reason) => {
        sharedConnection.error = headlessError(reason);
      }).finally(() => {
        sharedConnection.running = false;
      });
      return { ok: true, queued: false } as T;
    }
    if (method === 'POST' && /^\/api\/sessions\/[^/]+\/abort$/.test(path)) await bridge.stop();
    const result = await bridge.request<T>(method as 'GET' | 'POST' | 'PUT' | 'DELETE', path, body);
    // No event socket says what an action changed, so read it back now instead of at the next poll.
    if (method !== 'GET') void sharedStore.loadState().then(() => sharedStore.refreshChat()).catch(() => undefined);
    return result;
  }
}

function shared(): DesktopHeadlessBridge {
  const bridge = desktop()?.headless;
  if (!bridge) throw new Error('Open the Howlness desktop app to use a shared session.');
  return bridge;
}

/** One remote store for the shared conversation pane, kept apart from the local app store. */
export const sharedStore = new Store(new SharedApi(), true);
