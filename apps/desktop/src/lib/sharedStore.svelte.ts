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

  override async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!path.startsWith('/api/')) throw new Error('Invalid shared request.');
    const bridge = desktop()?.headless;
    if (!bridge) throw new Error('Open the Howlness desktop app to use a shared session.');
    const message = /^\/api\/sessions\/([^/]+)\/message$/.exec(path);
    if (method === 'POST' && message && !sharedConnection.running) {
      const id = decodeURIComponent(message[1]!);
      const text = String((body as { text?: unknown } | undefined)?.text ?? '');
      sharedConnection.running = true;
      sharedConnection.error = '';
      void bridge.send(id, text).catch((reason) => {
        sharedConnection.error = headlessError(reason);
      }).finally(() => {
        sharedConnection.running = false;
      });
      return { ok: true, queued: false } as T;
    }
    if (method === 'POST' && /^\/api\/sessions\/[^/]+\/abort$/.test(path)) await bridge.stop();
    return bridge.request<T>(method as 'GET' | 'POST' | 'PUT' | 'DELETE', path, body);
  }
}

/** One remote store for the shared conversation pane, kept apart from the local app store. */
export const sharedStore = new Store(new SharedApi(), true);
