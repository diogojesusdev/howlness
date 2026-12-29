/**
 * The reads that keep a screen fresh and may take seconds (git, GitHub, a cluster). The browser opens six connections to
 * the engine at most, so without a limit these take all of them and a click waits for one to end. They share a few, and a
 * path never overlaps itself: while one read of it is out, everyone who asks again gets the one that follows it.
 */
const SLOW = /^\/api\/scopes\/[^/]+\/(?:git(?:[/?]|$)|openspec\/repo-candidates|openspec\/changes\/[^/]+\/(?:report|next-steps|related-prs|repos|env|checks|pr-comments|git)(?:\?|$))/;

export const isSlowRead = (path: string): boolean => SLOW.test(path);

export class SlowReads {
  #width: number;
  #active = 0;
  #waiting: Array<() => void> = [];
  #paths = new Map<string, { running: Promise<unknown>; next: Promise<unknown> | null }>();

  constructor(width = 3) {
    this.#width = width;
  }

  read<T>(path: string, run: () => Promise<T>): Promise<T> {
    const known = this.#paths.get(path);
    if (known) {
      // The one that is out may have started before what the caller just heard of: the next one answers them all.
      known.next ??= known.running.then(() => undefined, () => undefined).then(() => this.#start(path, run));
      return known.next as Promise<T>;
    }
    return this.#start(path, run);
  }

  #start<T>(path: string, run: () => Promise<T>): Promise<T> {
    const running = this.#slot().then(run).finally(() => {
      this.#active -= 1;
      this.#waiting.shift()?.();
      if (this.#paths.get(path) === entry && !entry.next) this.#paths.delete(path);
    });
    const entry: { running: Promise<unknown>; next: Promise<unknown> | null } = { running, next: null };
    this.#paths.set(path, entry);
    return running;
  }

  #slot(): Promise<void> {
    if (this.#active < this.#width) {
      this.#active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.#waiting.push(() => { this.#active += 1; resolve(); }));
  }
}
