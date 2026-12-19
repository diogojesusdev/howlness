import { api } from './api';
import { bareFilePaths, uniqueBarePath, type BareFileResolver } from './internalLinks';

/**
 * What a rendered message resolves bare file names (`PromptEditor.svelte`) against. `key` identifies the index it was
 * built from, scope included, so markdown's render cache never hands one scope's answer to another.
 */
export interface FileNameLookup {
  key: string;
  resolve: BareFileResolver;
  /** Whether the scope holds this exact path: a positive answer is a file that exists, absence proves nothing. */
  has(path: string): boolean;
}

/**
 * A scope's file names, one walk per scope, fetched from the engine. A message links `PromptEditor.svelte` only when
 * the scope holds exactly one file of that name (`internalLinks.fileOfCode`), which needs the whole list up front: the
 * alternative, resolving when the reader clicks, would show plain code until the click.
 *
 * The index is complete or it is not used: a walk the engine cut short cannot promise a name is the only one of its
 * kind, and a bare name then stays code as it did before. A scope whose files changed keeps last fetched list for the
 * session; a stale name only ever resolves to a file that exists.
 */
class FileNameIndexes {
  private entries = $state<Record<string, FileNameLookup>>({});
  private inflight = new Map<string, Promise<void>>();

  /**
   * The lookup to render a scope's messages with, or undefined while it has none; reading it subscribes to the load.
   */
  lookup(scopeId: string | null): FileNameLookup | undefined {
    return scopeId ? this.entries[scopeId] : undefined;
  }

  /** Fetches a scope's file names once. A failed walk leaves the scope without an index, so names stay code. */
  ensure(scopeId: string): Promise<void> {
    if (this.entries[scopeId]) return Promise.resolve();
    const running = this.inflight.get(scopeId);
    if (running) return running;
    const next = this.load(scopeId).finally(() => this.inflight.delete(scopeId));
    this.inflight.set(scopeId, next);
    return next;
  }

  private async load(scopeId: string): Promise<void> {
    try {
      const { files, truncated } = await api.get<{ files: string[]; truncated: boolean }>(`/api/scopes/${encodeURIComponent(scopeId)}/file-names`);
      if (truncated) return;
      const index = bareFilePaths(files);
      const paths = new Set(files);
      this.entries[scopeId] = { key: `${scopeId}#1`, resolve: (name) => uniqueBarePath(index, name), has: (path) => paths.has(path) };
    } catch {
      // No index for this scope: a bare name renders as code, which is what it did before there was one.
    }
  }
}

export const fileNames = new FileNameIndexes();
