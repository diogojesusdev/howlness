import fs from 'node:fs';
import path from 'node:path';
import type { TimelineItem } from '@howlness/protocol';
import { paths } from './paths.js';
import { ensureDir } from './store.js';

/**
 * Append-only UI timeline per session. PI's own JSONL session file remains the
 * model context; this file is what the chat renders (tool args, results,
 * questions, approvals — things PI does not keep in a display-ready shape).
 */
export class TimelineStore {
  #cache = new Map<string, TimelineItem[]>();

  constructor() {
    ensureDir(paths.sessionsDir());
  }

  file(id: string): string {
    return path.join(paths.sessionsDir(), `${id}.timeline.jsonl`);
  }

  list(id: string): TimelineItem[] {
    const cached = this.#cache.get(id);
    if (cached) return cached;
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
    this.#cache.set(id, items);
    return items;
  }

  append(id: string, item: TimelineItem): void {
    const items = this.list(id);
    items.push(item);
    try {
      fs.appendFileSync(this.file(id), `${JSON.stringify(item)}\n`, 'utf8');
    } catch {
      // if the file cannot be written the in-memory timeline still works
    }
  }

  clear(id: string): void {
    this.#cache.delete(id);
    fs.rmSync(this.file(id), { force: true });
  }

  /** Replace an item with the same id (question answered, tool finished). */
  replace(id: string, item: TimelineItem): void {
    const items = this.list(id);
    const index = items.findIndex((entry) => entry.id === item.id);
    if (index < 0) {
      this.append(id, item);
      return;
    }
    items[index] = item;
    this.#write(id, items);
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

  #write(id: string, items: TimelineItem[]): void {
    try {
      fs.writeFileSync(this.file(id), `${items.map((entry) => JSON.stringify(entry)).join('\n')}\n`, 'utf8');
    } catch {
      // best effort
    }
  }

  remove(id: string): void {
    this.#cache.delete(id);
    fs.rmSync(this.file(id), { force: true });
  }
}

export const timelineItemId = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => {
      if (!block || typeof block !== 'object') return '';
      const value = block as { type?: string; text?: string; thinking?: string };
      if (value.type === 'text' && typeof value.text === 'string') return value.text;
      if (value.type === 'thinking' && typeof value.thinking === 'string') return value.thinking;
      return '';
    })
    .filter(Boolean)
    .join('\n');
}
