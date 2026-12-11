/**
 * The conversations the user recently looked at, kept in memory so switching back shows the last state at once
 * instead of an empty chat while the engine answers.
 *
 * Bounded on purpose: reading an entry marks it as the most recent, and when a new one pushes the cache over the
 * limit the least recently read conversation is dropped. The cache is a convenience, never the truth: the store
 * refreshes the open session behind it, and a session that is gone is simply not in it.
 */
export class ChatCache<T> {
  readonly limit: number;
  #entries = new Map<string, T>();

  constructor(limit = 8) {
    this.limit = Math.max(1, Math.floor(limit));
  }

  get size(): number {
    return this.#entries.size;
  }

  get(id: string): T | undefined {
    const value = this.#entries.get(id);
    if (value === undefined) return undefined;
    // Re-insert to mark it as the most recently read: Map keeps insertion order.
    this.#entries.delete(id);
    this.#entries.set(id, value);
    return value;
  }

  set(id: string, value: T): void {
    this.#entries.delete(id);
    this.#entries.set(id, value);
    while (this.#entries.size > this.limit) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) break;
      this.#entries.delete(oldest);
    }
  }

  delete(id: string): void {
    this.#entries.delete(id);
  }

  has(id: string): boolean {
    return this.#entries.has(id);
  }
}
