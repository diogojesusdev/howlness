import type { EngineEvent } from '@howlness/protocol';
import type { WebSocket } from 'ws';
import { redactValue } from './secrets.js';
import { nowIso } from './store.js';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type EventInput = DistributiveOmit<EngineEvent, 'seq' | 'at'>;

const RING = 4000;

/**
 * Single event bus for the engine: one monotonic sequence across sessions, a
 * replay buffer for reconnects, and per-socket backpressure protection.
 */
export class EventHub {
  #seq = 0;
  #ring: EngineEvent[] = [];
  #clients = new Set<WebSocket>();
  #listeners = new Set<(event: EngineEvent) => void>();

  get seq(): number {
    return this.#seq;
  }

  /** In-process listeners (feature modules); a throwing listener never breaks publishing. */
  subscribe(listener: (event: EngineEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  publish(event: EventInput): EngineEvent {
    // Stored secrets are masked before the event reaches the UI or the replay
    // buffer: a command that printed one leaves ***NAME*** here, not the value.
    const full = { ...redactValue(event), seq: ++this.#seq, at: nowIso() } as EngineEvent;
    this.#ring.push(full);
    if (this.#ring.length > RING) this.#ring.splice(0, this.#ring.length - RING);
    const payload = JSON.stringify(full);
    for (const socket of this.#clients) {
      if (socket.readyState !== 1) continue;
      // 1 MB buffered means a stalled client; drop it instead of growing memory.
      if (socket.bufferedAmount > 1_000_000) continue;
      socket.send(payload);
    }
    for (const listener of this.#listeners) {
      try {
        listener(full);
      } catch (error) {
        console.error(`[events] listener failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return full;
  }

  attach(socket: WebSocket): void {
    this.#clients.add(socket);
    socket.on('close', () => this.#clients.delete(socket));
    socket.on('error', () => this.#clients.delete(socket));
    socket.send(JSON.stringify({ type: 'hello', sessionId: '', seq: this.#seq, at: nowIso() }));
  }

  /** Events with seq > after, oldest first. */
  since(after: number): EngineEvent[] {
    return this.#ring.filter((event) => event.seq > after);
  }

  get clientCount(): number {
    return this.#clients.size;
  }
}
