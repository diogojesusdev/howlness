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

  get seq(): number {
    return this.#seq;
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
