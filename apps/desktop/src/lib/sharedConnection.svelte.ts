import type { ApprovalDecision, SessionSummary } from '@howlness/protocol';
import { desktop } from './boot';

const KEY = 'howlness-headless-url';

/** The plain message of a task error, without Electron's "Error invoking remote method" wrapper. */
export function headlessError(reason: unknown): string {
  return (reason instanceof Error ? reason.message : String(reason)).replace(/^Error invoking remote method '[^']+': Error: /, '');
}

/**
 * The connection to the shared Howlness server: its address on this machine (kept in localStorage), whether it is
 * connected, and the last session list the server sent. Connecting is setup in Settings; its sessions show in the
 * Workspace rail's Shared server section.
 */
class SharedConnection {
  url = $state(typeof localStorage === 'undefined' ? '' : localStorage.getItem(KEY) ?? '');
  ready = $state(false);
  connecting = $state(false);
  /** A shared turn runs or waits for this PC; while it does, its chat and session list stay put. */
  running = $state(false);
  error = $state('');
  sessions = $state<SessionSummary[]>([]);
  #listing = false;

  /** Connects (or reconnects) to `url`, keeping the session list it answers with. */
  async connect(url: string): Promise<void> {
    const bridge = desktop()?.headless;
    const address = url.trim();
    if (!bridge) throw new Error('Open the Howlness desktop app to connect to a shared server.');
    if (!address) throw new Error('Enter the HTTPS address of your shared Howlness server.');
    this.connecting = true;
    this.error = '';
    try {
      const sessions = await bridge.connect(address);
      this.url = address;
      this.sessions = sessions;
      this.ready = true;
      localStorage.setItem(KEY, address);
    } catch (reason) {
      this.error = headlessError(reason);
      throw reason;
    } finally {
      this.connecting = false;
    }
  }

  /** Answers a tool approval waiting on the shared server for this client. */
  async approve(sessionId: string, approvalId: string, decision: ApprovalDecision): Promise<void> {
    const bridge = desktop()?.headless;
    if (!bridge) throw new Error('Open the Howlness desktop app to answer a shared approval.');
    await bridge.approve(sessionId, approvalId, decision);
  }

  /** Reloads the session list, connecting again with the saved address when not connected yet. */
  async refresh(): Promise<void> {
    const bridge = desktop()?.headless;
    if (!bridge || !this.url || this.connecting || this.running) return;
    if (!this.ready) {
      try {
        await this.connect(this.url);
      } catch {
        // The error is on the connection; the rail and Settings read it from there.
      }
      return;
    }
    if (this.#listing) return;
    this.#listing = true;
    try {
      this.sessions = await bridge.sessions();
      this.error = '';
    } catch (reason) {
      this.error = headlessError(reason);
    } finally {
      this.#listing = false;
    }
  }
}

export const sharedConnection = new SharedConnection();
