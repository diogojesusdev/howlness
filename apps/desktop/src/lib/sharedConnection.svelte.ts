import type { SessionSummary } from '@howlness/protocol';
import { desktop } from './boot';

const KEY = 'howlness-headless-url';

class SharedConnection {
  url = $state(typeof localStorage === 'undefined' ? '' : localStorage.getItem(KEY) ?? '');
  ready = $state(false);
  sessions = $state<SessionSummary[]>([]);

  async connect(url: string): Promise<void> {
    const bridge = desktop()?.headless;
    if (!bridge) throw new Error('Open the Howlness desktop app to connect to a shared server.');
    this.sessions = await bridge.connect(url);
    this.url = url.trim();
    this.ready = true;
    localStorage.setItem(KEY, this.url);
  }
}

export const sharedConnection = new SharedConnection();
