import fs from 'node:fs';
import path from 'node:path';
import { canonicalSessionValue, type TimelineItem } from '@howlness/protocol';
import { paths } from './paths.js';
import { redactValue } from './secrets.js';
import { ensureDir } from './store.js';

/**
 * Append-only UI timeline per session. PI's own JSONL session file remains the
 * model context; this file is what the chat renders (tool args, results,
 * questions, approvals — things PI does not keep in a display-ready shape).
 */
/** How long appended lines wait to be written together: a burst of tool results costs one write, not one each. */
const FLUSH_MS = 80;
const stores = new Set<TimelineStore>();
let exitHook = false;

export class TimelineStore {
  #cache = new Map<string, TimelineItem[]>();
  /** Lines appended since the last write, per session. The in-memory list is always current; only the disk lags. */
  #pending = new Map<string, string[]>();
  #timer: NodeJS.Timeout | null = null;

  constructor() {
    ensureDir(paths.sessionsDir());
    stores.add(this);
    if (!exitHook) {
      exitHook = true;
      process.once('exit', () => { for (const store of stores) store.flush(); });
    }
  }

  file(id: string): string {
    // Whoever asks for the path (an agent told to grep it) is about to read it.
    this.flush(id);
    return path.join(paths.sessionsDir(), `${id}.timeline.jsonl`);
  }

  /** Writes what is waiting: one append per session, however many lines it holds. */
  flush(id?: string): void {
    if (id === undefined) {
      if (this.#timer) clearTimeout(this.#timer);
      this.#timer = null;
    }
    for (const key of id === undefined ? [...this.#pending.keys()] : [id]) {
      const lines = this.#pending.get(key);
      if (!lines) continue;
      this.#pending.delete(key);
      try {
        fs.appendFileSync(path.join(paths.sessionsDir(), `${key}.timeline.jsonl`), lines.join(''), 'utf8');
      } catch {
        // if the file cannot be written the in-memory timeline still works
      }
    }
  }

  #queue(id: string, item: TimelineItem): void {
    const lines = this.#pending.get(id);
    if (lines) lines.push(`${JSON.stringify(item)}\n`);
    else this.#pending.set(id, [`${JSON.stringify(item)}\n`]);
    if (this.#timer) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.flush();
    }, FLUSH_MS);
    this.#timer.unref?.();
  }

  list(id: string): TimelineItem[] {
    const cached = this.#cache.get(id);
    if (cached) return cached;
    this.flush(id);
    let items: TimelineItem[] = [];
    try {
      const raw = fs.readFileSync(this.file(id), 'utf8');
      items = raw
        .split('\n')
        .filter((line) => line.trim().length > 0)
        .map((line) => {
          try {
            return JSON.parse(line) as TimelineItem;
          } catch {
            return null;
          }
        })
        .filter((item): item is TimelineItem => item !== null);
    } catch {
      items = [];
    }
    items = dedupe(items);
    // A message stored with an origin renamed since (the Workspace Master was 'orchestrator') reads under the name
    // the chat checks for; new rows are written with it already.
    items = items.map((item) => {
      if (item.kind !== 'user' || !item.from) return item;
      const from = canonicalSessionValue(item.from);
      return from !== item.from ? { ...item, from: from as typeof item.from } : item;
    });
    this.#cache.set(id, items);
    return items;
  }

  append(id: string, item: TimelineItem, persist = false): void {
    // The timeline is what the chat renders and what survives a restart on disk:
    // a stored secret that appeared in a tool result is masked before both.
    const safe = redactValue(item);
    const items = this.list(id);
    if (persist) fs.appendFileSync(this.file(id), `${JSON.stringify(safe)}\n`, 'utf8');
    else this.#queue(id, safe);
    items.push(safe);
  }

  clear(id: string): void {
    this.#cache.delete(id);
    this.#pending.delete(id);
    fs.rmSync(this.file(id), { force: true });
  }

  /**
   * Replace an item with the same id (question answered, tool finished).
   *
   * The file is append-only: the updated line is appended and `list` keeps the
   * last line per id. Rewriting the whole thread for every tool result made
   * finishing a tool O(thread size) — a long thread re-wrote hundreds of KB per
   * call, synchronously, while every other session waited on the event loop.
   */
  replace(id: string, item: TimelineItem): void {
    const safe = redactValue(item);
    const items = this.list(id);
    const index = items.findIndex((entry) => entry.id === safe.id);
    if (index < 0) {
      this.append(id, safe);
      return;
    }
    items[index] = safe;
    this.#queue(id, safe);
  }

  /** Write a whole imported history at once (the file does not exist yet). */
  seed(id: string, items: TimelineItem[]): void {
    const safe = items.map((item) => redactValue(item));
    this.#cache.set(id, safe);
    this.#write(id, safe);
  }

  /** Remove one item (the UI can delete a cancelled message). */
  removeItem(id: string, itemId: string): boolean {
    const items = this.list(id);
    const next = items.filter((item) => item.id !== itemId);
    if (next.length === items.length) return false;
    this.#cache.set(id, next);
    this.#write(id, next);
    return true;
  }

  /** Drops an item and everything after it (a rewind), returning how many items went; 0 when the item is not there. */
  truncateAt(id: string, itemId: string): number {
    const items = this.list(id);
    const index = items.findIndex((item) => item.id === itemId);
    if (index < 0) return 0;
    const kept = items.slice(0, index);
    this.#cache.set(id, kept);
    this.#write(id, kept);
    return items.length - index;
  }

  #write(id: string, items: TimelineItem[]): void {
    // The rewrite below holds everything, waiting lines included.
    this.#pending.delete(id);
    try {
      fs.writeFileSync(this.file(id), `${dedupe(items).map((entry) => JSON.stringify(entry)).join('\n')}\n`, 'utf8');
    } catch {
      // best effort
    }
  }

  remove(id: string): void {
    this.#cache.delete(id);
    this.#pending.delete(id);
    fs.rmSync(this.file(id), { force: true });
  }
}

export const timelineItemId = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

/** Append-only files repeat an id when an item was replaced: the last line wins, the first position sticks. */
function dedupe(items: TimelineItem[]): TimelineItem[] {
  const positions = new Map<string, number>();
  const out: TimelineItem[] = [];
  for (const item of items) {
    const at = positions.get(item.id);
    if (at === undefined) {
      positions.set(item.id, out.length);
      out.push(item);
    } else {
      out[at] = item;
    }
  }
  return out;
}

/** The answer a message carries. Reasoning is a `thinking` block, not an answer: it has its own item. */
export function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content;
  return partsOfContent(content, 'text', 'text').join('\n');
}

/** The reasoning a message carries, which reads as its own quiet item rather than as part of the reply. */
export function thinkingOfContent(content: unknown): string {
  return partsOfContent(content, 'thinking', 'thinking').join('\n\n');
}

function partsOfContent(content: unknown, type: 'text' | 'thinking', field: 'text' | 'thinking'): string[] {
  if (!Array.isArray(content)) return [];
  return content
    .map((block) => {
      if (!block || typeof block !== 'object') return '';
      const value = block as { type?: string; text?: string; thinking?: string };
      return value.type === type && typeof value[field] === 'string' ? value[field] : '';
    })
    .filter((part) => part.trim().length > 0);
}
