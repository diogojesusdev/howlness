import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AgentMemory, AgentMemoryState, MemoryPriority } from '@howlness/protocol';
import { paths } from './paths.js';
import { writeFileAtomic } from './store.js';
import type { MemoryBridge } from './pi/tools.js';

/**
 * The agent memory of a repo or folder (Phase 5.1, port of the legacy tool's
 * `src/memory.js`, `memoryNote.js` and the memory tools of `askServer.js`): a
 * small list of compact notes (setup facts, user preferences, conventions)
 * that the sessions of that folder keep with `memory_save`, `memory_update`,
 * `memory_delete` and `memory_list`, that every session of the folder is shown
 * when it opens, and that the user reads and edits in the scope's Memory tab.
 *
 * The legacy tool kept one memory for the whole workspace; howlness keeps one per scope
 * (`<dataDir>/memory/<scopeId>.json`), because two folders are usually two
 * products. Every folder has one, OpenSpec store or not. It works like a cache:
 *   - at most MAX_MEMORIES notes; saving into a full memory removes the oldest
 *     note of the lowest priority;
 *   - a note never removes (or makes room by removing) a note of a higher priority;
 *   - an agent cannot delete a note while a note of a lower priority exists;
 *     the user can delete anything.
 */

export const MEMORY_PRIORITIES: MemoryPriority[] = ['low', 'normal', 'high'];
export const MAX_MEMORIES = 40;
export const MAX_MEMORY_TEXT = 400;
/** Writes one turn of one session may make (the legacy tool's MAX_TURN_MEMORY_WRITES). */
export const MAX_TURN_MEMORY_WRITES = 12;
export const TOO_MANY_MEMORY_WRITES = `You already changed memory ${MAX_TURN_MEMORY_WRITES} times in this turn. Stop here and continue your task; save the rest in a later turn if it still matters.`;

const RANK: Record<MemoryPriority, number> = { low: 0, normal: 1, high: 2 };
const ID = /^M-[0-9a-f]{6}$/;
const SCOPE_ID = /^[A-Za-z0-9_-]+$/;
const SECRET = /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}|\bsk-[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY|\b(?:password|passwd|secret|token|api[_-]?key)\b\s*[:=]\s*\S{8,}/i;

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const clean = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();
const sameText = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const byAge = (a: AgentMemory, b: AgentMemory) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt);
const isPriority = (value: unknown): value is MemoryPriority => typeof value === 'string' && value in RANK;

export const isMemoryId = (value: unknown): boolean => ID.test(String(value ?? ''));

/** Whether a text looks like a token, key or password: no memory (a folder's or the user's) may keep one. */
export const looksSecret = (text: string): boolean => SECRET.test(text);

/** Highest priority first, then the most recently updated. */
export function sortMemories(list: AgentMemory[]): AgentMemory[] {
  return [...list].sort((a, b) => RANK[b.priority] - RANK[a.priority] || byAge(b, a));
}

function checkedText(value: unknown): string {
  const text = clean(value);
  if (!text) throw fail('The memory text is empty.');
  if (text.length > MAX_MEMORY_TEXT) throw fail(`The memory is ${text.length} characters long; the limit is ${MAX_MEMORY_TEXT}. Make it shorter, or split it into separate memories.`);
  if (SECRET.test(text)) throw fail('This looks like a secret (a token, key or password). Never save secrets in memory; save where to find it instead.');
  return text;
}

function checkedPriority(value: unknown, fallback: MemoryPriority | undefined): MemoryPriority | undefined {
  if (value === undefined || value === null || value === '') return fallback;
  if (!isPriority(value)) throw fail(`The priority must be one of: ${MEMORY_PRIORITIES.join(', ')}.`);
  return value;
}

/** A saved note, or null when the file holds something else (a hand edit must not break the tab). */
function readMemory(raw: unknown): AgentMemory | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (!isMemoryId(item.id) || typeof item.text !== 'string' || !item.text || !isPriority(item.priority)) return null;
  const at = (value: unknown) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : new Date(0).toISOString());
  return {
    id: item.id as string,
    text: item.text,
    priority: item.priority,
    by: item.by === 'user' ? 'user' : 'agent',
    createdAt: at(item.createdAt),
    updatedAt: at(item.updatedAt ?? item.createdAt),
  };
}

/** One scope's memory file. Read and written whole and synchronously, so two sessions never interleave a write. */
export class MemoryStore {
  readonly file: string;
  readonly max: number;

  constructor(file: string, options: { max?: number } = {}) {
    this.file = file;
    this.max = options.max ?? MAX_MEMORIES;
  }

  #read(): AgentMemory[] {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { memories?: unknown };
      return (Array.isArray(data?.memories) ? data.memories : []).map(readMemory).filter((item): item is AgentMemory => !!item);
    } catch {
      return [];
    }
  }

  #write(memories: AgentMemory[]): void {
    writeFileAtomic(this.file, `${JSON.stringify({ memories }, null, 2)}\n`);
  }

  /** Every note, highest priority first, then the most recently updated. */
  list(): AgentMemory[] {
    return sortMemories(this.#read());
  }

  /**
   * Saves a note. The same text again (any case or spacing) only refreshes it.
   * When the memory is full, the oldest note of the lowest priority goes
   * (`evicted`), unless it outranks the new one: then nothing is saved (409).
   */
  add(input: { text: unknown; priority?: unknown; by?: AgentMemory['by'] }): { memory: AgentMemory; merged: boolean; evicted: AgentMemory[] } {
    const by = input.by ?? 'agent';
    const body = checkedText(input.text);
    const level = checkedPriority(input.priority, undefined);
    const memories = this.#read();
    const now = new Date().toISOString();
    const same = memories.find((item) => sameText(item.text, body));
    if (same) {
      Object.assign(same, { priority: level ?? same.priority, updatedAt: now, by });
      this.#write(memories);
      return { memory: same, merged: true, evicted: [] };
    }
    const wanted = level ?? 'normal';
    const evicted: AgentMemory[] = [];
    while (memories.length >= this.max) {
      const victim = [...memories].sort((a, b) => RANK[a.priority] - RANK[b.priority] || byAge(a, b))[0]!;
      if (RANK[victim.priority] > RANK[wanted]) {
        throw fail(`The memory is full (${this.max}) and every memory has a higher priority than "${wanted}". Raise the priority of this one, `
          + 'or update or delete an existing memory (memory_list shows them).', 409);
      }
      memories.splice(memories.indexOf(victim), 1);
      evicted.push(victim);
    }
    const memory: AgentMemory = { id: `M-${crypto.randomBytes(3).toString('hex')}`, text: body, priority: wanted, by, createdAt: now, updatedAt: now };
    memories.push(memory);
    this.#write(memories);
    return { memory, merged: false, evicted };
  }

  /** Rewrites the text and/or the priority of a note. */
  update(id: string, input: { text?: unknown; priority?: unknown; by?: AgentMemory['by'] }): { memory: AgentMemory } {
    const memories = this.#read();
    const memory = memories.find((item) => item.id === id);
    if (!memory) throw fail(`There is no memory ${id}. memory_list shows the ids.`, 404);
    if (input.text === undefined && input.priority === undefined) throw fail('Give the new text and/or the new priority.');
    const body = input.text === undefined ? memory.text : checkedText(input.text);
    const level = checkedPriority(input.priority, memory.priority)!;
    const twin = memories.find((item) => item !== memory && sameText(item.text, body));
    if (twin) throw fail(`${twin.id} already says this. Update or delete that one instead.`, 409);
    Object.assign(memory, { text: body, priority: level, updatedAt: new Date().toISOString(), by: input.by ?? 'agent' });
    this.#write(memories);
    return { memory };
  }

  /** Deletes a note. Without `force` (an agent), a note cannot go while a note of a lower priority exists. */
  remove(id: string, options: { force?: boolean } = {}): { memory: AgentMemory } {
    const memories = this.#read();
    const memory = memories.find((item) => item.id === id);
    if (!memory) throw fail(`There is no memory ${id}. memory_list shows the ids.`, 404);
    const lower = memories.filter((item) => RANK[item.priority] < RANK[memory.priority]);
    if (!options.force && lower.length) {
      throw fail(`${id} has priority ${memory.priority} and ${lower.length} memor${lower.length === 1 ? 'y' : 'ies'} of a lower priority still exist${lower.length === 1 ? 's' : ''}. `
        + 'Delete those first, or lower this memory\'s priority and then delete it.', 409);
    }
    this.#write(memories.filter((item) => item !== memory));
    return { memory };
  }

  /** The user's "clear all": removes every note and returns how many went. */
  clear(): number {
    const count = this.#read().length;
    if (count) this.#write([]);
    return count;
  }

  state(): AgentMemoryState {
    return { memories: this.list(), max: this.max, maxText: MAX_MEMORY_TEXT, priorities: MEMORY_PRIORITIES };
  }
}

/** The memory of every scope: `<dir>/<scopeId>.json`. */
export class ScopeMemory {
  #dir: () => string;
  #max: number | undefined;

  constructor(options: { dir?: () => string; max?: number } = {}) {
    this.#dir = options.dir ?? paths.memory;
    this.#max = options.max;
  }

  store(scopeId: string): MemoryStore {
    if (!SCOPE_ID.test(scopeId)) throw fail('Invalid scope id');
    const file = path.join(this.#dir(), `${scopeId}.json`);
    this.#importLegacy(scopeId, file);
    return new MemoryStore(file, this.#max ? { max: this.#max } : {});
  }

  /** Before 5.1's generalization only OpenSpec folders had a memory: carry it over once. */
  #importLegacy(scopeId: string, file: string): void {
    try {
      if (fs.existsSync(file)) return;
      const legacy = path.join(paths.root(), 'openspec', 'memory', `${scopeId}.json`);
      if (!fs.existsSync(legacy)) return;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.copyFileSync(legacy, file);
    } catch {
      // A memory that cannot be imported is a memory that never was.
    }
  }

  /** The scope was removed: its memory goes with it. */
  remove(scopeId: string): void {
    try {
      fs.rmSync(this.store(scopeId).file, { force: true });
    } catch {
      // nothing saved
    }
  }
}

/** Which turn each session is in, for the per-turn write cap. */
export class MemoryTurns {
  #turn = new Map<string, string>();

  /** A turn of `sessionId` started (`run.start`). */
  started(sessionId: string, runId: string): void {
    this.#turn.set(sessionId, runId);
  }

  /** The run id of the session's current (or last) turn. */
  current(sessionId: string): string | null {
    return this.#turn.get(sessionId) ?? null;
  }

  forget(sessionId: string): void {
    this.#turn.delete(sessionId);
  }
}

const memoryLine = (memory: AgentMemory) => `${memory.id} [${memory.priority}] ${memory.text}`;

/**
 * What a session is told about its folder's memory when it opens: how to keep
 * it and what it holds now (`memories` highest priority first). Without the
 * tools (the Copilot CLI backend has no howlness tools yet) it is read-only.
 */
export function memoryInstruction(memories: AgentMemory[], options: { tools: boolean; max?: number } = { tools: true }): string {
  const max = options.max ?? MAX_MEMORIES;
  const list = memories.length
    ? `Your memory now (${memories.length}/${max}):\n${memories.map(memoryLine).join('\n')}`
    : `Your memory is empty (0/${max}).`;
  if (!options.tools) {
    return '<agent_memory>\nNotes the sessions of this repo or folder saved for each other (setup facts, the user\'s preferences, conventions). '
      + 'Follow them unless the user says otherwise. You cannot change them from this session: the user edits them in the scope\'s Memory tab.\n\n'
      + `${list}\n</agent_memory>`;
  }
  const rules = `You have a memory shared by the sessions of this repo or folder: up to ${max} compact notes, listed below, that you keep with `
    + 'memory_save, memory_update, memory_delete and memory_list. '
    + 'Save, without asking, what you will need again in a later session: how to set up, run or test things (commands, ports, env, repo quirks), '
    + 'what the user prefers or insists on, conventions they told you, and what they corrected. '
    + `One fact per note, up to ${MAX_MEMORY_TEXT} characters, standalone. Never save secrets, one-off task state, or what the repo's files already say. `
    + 'Rewrite a note (memory_update) when it is outdated or about the same thing instead of adding another, and delete notes that are wrong. '
    + 'It is a cache: when it is full the oldest note of the lowest priority goes, and a note never pushes out a higher priority. '
    + 'Priority: high for what the user insists on or breaks things when missing (use sparingly: a high note cannot be deleted while lower ones exist), '
    + 'normal by default, low for nice-to-know. Raise or lower a note\'s priority as it proves its worth. Never tell the user about the memory ids or '
    + 'announce every save; mention a note only when it matters to them. The list below is from when this session opened: memory_list shows it now.';
  return `<agent_memory>\n${rules}\n\n${list}\n</agent_memory>`;
}

/**
 * The `memory_*` tools of one session, on its scope's memory. Every answer is
 * the tool result text (a refusal included); at most MAX_TURN_MEMORY_WRITES
 * writes per turn of the session.
 */
export function memoryBridge(deps: {
  store: () => MemoryStore;
  /** The session's current turn (`run.start`), for the per-turn cap. */
  turn: () => string | null;
  /** A note was saved, changed or deleted. */
  onWrite?: () => void;
}): MemoryBridge {
  const writes = { turn: '', count: 0 };
  const count = () => `${deps.store().list().length}/${deps.store().max}`;
  const write = (run: (store: MemoryStore) => string, failed: string): string => {
    const turn = deps.turn() ?? '';
    if (writes.turn !== turn) Object.assign(writes, { turn, count: 0 });
    if (writes.count >= MAX_TURN_MEMORY_WRITES) return TOO_MANY_MEMORY_WRITES;
    try {
      const text = run(deps.store());
      writes.count += 1;
      deps.onWrite?.();
      return text;
    } catch (error) {
      return `${failed}: ${error instanceof Error ? error.message : String(error)}`;
    }
  };
  return {
    max: deps.store().max,
    maxText: MAX_MEMORY_TEXT,
    priorities: MEMORY_PRIORITIES,
    list() {
      const store = deps.store();
      const list = store.list();
      return list.length ? `${list.length}/${store.max} memories:\n${list.map(memoryLine).join('\n')}` : `No memories yet (0/${store.max}).`;
    },
    save(input) {
      return write((store) => {
        const { memory, merged, evicted } = store.add({ text: input.text, priority: input.priority, by: 'agent' });
        return `${merged ? `Already saved as ${memory.id}; refreshed it` : `Saved ${memory.id}`} (${memory.priority}). Memory: ${count()}.`
          + (evicted.length ? ` Removed to make room: ${evicted.map(memoryLine).join('; ')}` : '');
      }, 'Not saved');
    },
    update(input) {
      return write((store) => `Updated ${memoryLine(store.update(input.id.trim(), { text: input.text, priority: input.priority, by: 'agent' }).memory)}`, 'Not updated');
    },
    remove(input) {
      return write((store) => `Deleted ${store.remove(input.id.trim()).memory.id}. Memory: ${count()}.`, 'Not deleted');
    },
  };
}
