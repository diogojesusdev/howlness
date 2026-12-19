import { api } from './api';
import { fileNames } from './fileNames.svelte';
import type { FileExistsLookup } from './internalLinks';

/**
 * Where a file reference of a rendered message is resolved: the workspace it belongs to, the session (for files linked
 * from a session's own state folder) and the session's OpenSpec change (for the code repos it cites).
 */
export interface FileRefContext {
  scopeId: string | null;
  sessionId: string | null;
  change: string | null;
}

/** A file that exists stays one: a path is asked again only after this, so a deletion is seen on the next check. */
const FRESH_MS = 30_000;
/** A missing file may be written any moment, so an absent answer is asked again on the next render after this. */
const ABSENT_FRESH_MS = 1_000;
/** Paths per request: a long reply asks in a few batches rather than in one unbounded body. */
const BATCH_SIZE = 100;

const contextKey = (context: FileRefContext) => `${context.scopeId ?? ''}|${context.sessionId ?? ''}|${context.change ?? ''}`;

/**
 * Whether the file references of rendered messages exist, so only those become links. A render asks `lookup(context)`
 * for a synchronous answer: `has(path)` is true only when the path is known (or listed by the scope's file index) to
 * be a file, so a missing one stays plain code or text. The render also records every path it asked about, and
 * `ensure` checks the unknown or stale ones in one batch against the engine (`/api/scopes/:id/file-refs`, the same
 * resolution chain the hover card and the click use), then re-renders the messages with the answer.
 *
 * Answers are kept 30 seconds, a path already in flight is not asked again, and a path the engine cannot be asked
 * about stays plain: a file created during a session becomes a link on the next render after it exists, and a deleted
 * one stops being a link once its answer is re-checked.
 */
class FileExistence {
  private answers = $state<Record<string, { exists: boolean; at: number }>>({});
  /** Per context, bumped when an answer changes, so markdown's render cache tells the two renders apart. */
  private generations = $state<Record<string, number>>({});
  private inflight = new Set<string>();

  /** The lookup to render a message with; `seen` collects the paths the render asked about. */
  lookup(context: FileRefContext, seen?: Set<string>): FileExistsLookup {
    const prefix = contextKey(context);
    return {
      key: `${prefix}#${this.generations[prefix] ?? 0}`,
      has: (path: string) => {
        seen?.add(path);
        return this.known(context, prefix, path);
      },
    };
  }

  /** A known answer wins; a path the scope's file index lists is a file; everything else is unknown (plain). */
  private known(context: FileRefContext, prefix: string, path: string): boolean {
    const answer = this.answers[`${prefix}\u0000${path}`];
    if (answer) return answer.exists;
    return !!context.scopeId && fileNames.lookup(context.scopeId)?.has(path) === true;
  }

  /** Asks the engine about the paths that are unknown or stale. Never throws: a failed check leaves them plain. */
  async ensure(context: FileRefContext, paths: Iterable<string>): Promise<void> {
    const scopeId = context.scopeId;
    if (!scopeId) return;
    const prefix = contextKey(context);
    const now = Date.now();
    const wanted: string[] = [];
    for (const path of new Set(paths)) {
      if (!path) continue;
      const key = `${prefix}\u0000${path}`;
      if (this.inflight.has(key)) continue;
      const answer = this.answers[key];
      if (answer && now - answer.at <= (answer.exists ? FRESH_MS : ABSENT_FRESH_MS)) continue;
      this.inflight.add(key);
      wanted.push(path);
    }
    if (wanted.length === 0) return;
    try {
      for (let index = 0; index < wanted.length; index += BATCH_SIZE) {
        await this.check(scopeId, context, prefix, wanted.slice(index, index + BATCH_SIZE));
      }
    } finally {
      for (const path of wanted) this.inflight.delete(`${prefix}\u0000${path}`);
    }
  }

  private async check(scopeId: string, context: FileRefContext, prefix: string, paths: string[]): Promise<void> {
    try {
      const { existing } = await api.post<{ existing: string[] }>(`/api/scopes/${encodeURIComponent(scopeId)}/file-refs`, {
        ...(context.sessionId ? { sessionId: context.sessionId } : {}),
        ...(context.change ? { change: context.change } : {}),
        paths,
      });
      const found = new Set(existing ?? []);
      const at = Date.now();
      let changed = false;
      for (const path of paths) {
        const exists = found.has(path);
        if (this.known(context, prefix, path) !== exists) changed = true;
        this.answers[`${prefix}\u0000${path}`] = { exists, at };
      }
      if (changed) this.generations[prefix] = (this.generations[prefix] ?? 0) + 1;
    } catch {
      // The path stays unknown: it stays plain code or text until a later render asks again.
    }
  }
}

export const fileExists = new FileExistence();
