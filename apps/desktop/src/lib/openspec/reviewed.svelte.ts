import type { ChangeDetail } from '@howlness/protocol';

/**
 * The user's own "I have read this" ticks on the files of a change (the
 * 📄 Files row and the file overlay). Nothing else reads them, so they live in
 * this machine's localStorage, per folder and change. A tick remembers the
 * etags of the file(s) it covered: when a file changes after it was ticked the
 * tick turns into "changed since review" instead of silently staying green.
 */

export type ReviewMark = 'none' | 'reviewed' | 'changed';

const keyOf = (scopeId: string, change: string) => `howlness.openspec.reviewed.${scopeId}.${change}`;

/** The paths a Files chip (an artifact id, `summary`, or a document path) stands for. */
export function chipPaths(detail: ChangeDetail, id: string): string[] {
  const artifact = detail.artifacts.find((item) => item.id === id);
  if (artifact) return artifact.paths;
  if (id === 'summary' && detail.humanSummary?.exists) return [detail.humanSummary.path];
  return [id];
}

/** What a tick compares against: the etags of the chip's files, in path order (empty when none is loaded). */
export function chipSignature(detail: ChangeDetail, id: string): string {
  const paths = chipPaths(detail, id);
  const byPath = new Map(detail.documents.map((doc) => [doc.path, doc.etag]));
  const bySummary = id === 'summary' ? detail.documents.find((doc) => doc.name === 'summary.md')?.etag : undefined;
  return [...paths].sort().map((path) => byPath.get(path) ?? bySummary ?? '?').join('|');
}

class ReviewedFiles {
  /** Read lazily from localStorage; plain, so reading during a render never writes state. */
  #data: Record<string, Record<string, string>> = {};
  /** Bumped on every tick, so what reads a mark follows it. */
  #version = $state(0);

  #read(key: string): Record<string, string> {
    if (!(key in this.#data)) {
      let stored: Record<string, string> = {};
      try {
        const raw = localStorage.getItem(key);
        if (raw) stored = JSON.parse(raw) as Record<string, string>;
      } catch {
        // A broken entry just starts over.
      }
      this.#data[key] = stored;
    }
    return this.#data[key]!;
  }

  mark(scopeId: string, detail: ChangeDetail, id: string): ReviewMark {
    void this.#version;
    const saved = this.#read(keyOf(scopeId, detail.id))[id];
    if (saved === undefined) return 'none';
    return saved === chipSignature(detail, id) ? 'reviewed' : 'changed';
  }

  /** Ticks (with the files as they are now) or clears one chip. */
  set(scopeId: string, detail: ChangeDetail, id: string, reviewed: boolean): void {
    const key = keyOf(scopeId, detail.id);
    const next = { ...this.#read(key) };
    if (reviewed) next[id] = chipSignature(detail, id);
    else delete next[id];
    this.#data[key] = next;
    this.#version += 1;
    try {
      if (Object.keys(next).length) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    } catch {
      // Storage full or blocked: the tick still holds for this window.
    }
  }

  /** A click on the tick: a reviewed file is cleared, anything else (new or changed) is ticked as it is now. */
  toggle(scopeId: string, detail: ChangeDetail, id: string): void {
    this.set(scopeId, detail, id, this.mark(scopeId, detail, id) !== 'reviewed');
  }
}

export const reviewedFiles = new ReviewedFiles();

export const reviewTitle: Record<ReviewMark, string> = {
  none: 'Not reviewed yet: click to mark it reviewed (only for you, on this machine)',
  reviewed: 'Reviewed: click to clear',
  changed: 'Changed since you reviewed it: click to mark it reviewed again',
};
