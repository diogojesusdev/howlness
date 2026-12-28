import crypto from 'node:crypto';
import fs from 'node:fs';
import type { GlossaryEntry, Settings, UserMemoryLimits, UserMemoryState, UserNote, UserNoteKind } from '@howlness/protocol';
import { looksSecret, MAX_TURN_MEMORY_WRITES } from './memory.js';
import { paths } from './paths.js';
import { writeFileAtomic } from './store.js';
import type { UserMemoryBridge } from './pi/tools.js';

/**
 * What the agents know about the person they work for, across every folder: notes
 * (preferences, how they want agents to write, background) and a glossary (words
 * they use with a meaning an agent would not guess). It lives in one file,
 * `<dataDir>/user-memory.json`, and every session is shown it when it opens, ahead
 * of the folder's own memory (`memory.ts`).
 *
 * It is not a cache like the folder memory: nothing is evicted. A full memory
 * refuses new entries until the user raises a limit or removes something, and an
 * agent can add and rewrite but never delete; only the user deletes (Settings > You).
 * The limits are global (`Settings.userMemory`), clamped here to a sane range.
 */

export const USER_NOTE_KINDS: UserNoteKind[] = ['preference', 'style', 'background'];

export const DEFAULT_USER_MEMORY: UserMemoryLimits = {
  maxNotes: 30,
  maxNoteText: 300,
  maxGlossary: 100,
  maxMeaningText: 200,
  maxInjectedChars: 3000,
};

/** The range each limit may take: the Settings page cannot save a value outside it. */
export const USER_MEMORY_RANGES: Record<keyof UserMemoryLimits, [number, number]> = {
  maxNotes: [1, 200],
  maxNoteText: [40, 1000],
  maxGlossary: [1, 500],
  maxMeaningText: [40, 600],
  maxInjectedChars: [500, 12_000],
};

export const MAX_TERM_TEXT = 60;
export const MAX_ALIASES = 5;

const NOTE_ID = /^U-[0-9a-f]{6}$/;

const count = (value: unknown, fallback: number, [min, max]: [number, number]): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : fallback;

/** The stored limits with every missing or silly value replaced by its default. */
export function userMemoryLimits(settings: Pick<Settings, 'userMemory'> | null | undefined): UserMemoryLimits {
  const stored = settings?.userMemory ?? {};
  const out = { ...DEFAULT_USER_MEMORY };
  for (const key of Object.keys(out) as Array<keyof UserMemoryLimits>) out[key] = count(stored[key], DEFAULT_USER_MEMORY[key], USER_MEMORY_RANGES[key]);
  return out;
}

/** Whether agents may write to the user memory (the switch in Settings > You; on by default). */
export const userMemoryWritesOn = (settings: Pick<Settings, 'userMemory'> | null | undefined): boolean => settings?.userMemory?.agentWrites !== false;

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const clean = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();
const key = (value: string) => clean(value).toLowerCase();
const isKind = (value: unknown): value is UserNoteKind => typeof value === 'string' && (USER_NOTE_KINDS as string[]).includes(value);
const stamp = (value: unknown, fallback = new Date(0).toISOString()) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : fallback);
const newest = (a: { updatedAt: string }, b: { updatedAt: string }) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
const byTerm = (a: GlossaryEntry, b: GlossaryEntry) => a.term.localeCompare(b.term, undefined, { sensitivity: 'base' });
const noSecret = (text: string, what: string) => {
  if (looksSecret(text)) throw fail(`This ${what} looks like a secret (a token, key or password). Never save secrets in memory; save where to find it instead.`);
};

function readNote(raw: unknown): UserNote | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.id !== 'string' || !NOTE_ID.test(item.id) || typeof item.text !== 'string' || !item.text || !isKind(item.kind)) return null;
  return {
    id: item.id,
    kind: item.kind,
    text: item.text,
    by: item.by === 'user' ? 'user' : 'agent',
    createdAt: stamp(item.createdAt),
    updatedAt: stamp(item.updatedAt, stamp(item.createdAt)),
  };
}

function readEntry(raw: unknown): GlossaryEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Record<string, unknown>;
  const term = clean(item.term);
  const meaning = clean(item.meaning);
  if (!term || !meaning) return null;
  return {
    term,
    meaning,
    aliases: Array.isArray(item.aliases) ? item.aliases.map(clean).filter(Boolean).slice(0, MAX_ALIASES) : [],
    by: item.by === 'user' ? 'user' : 'agent',
    createdAt: stamp(item.createdAt),
    updatedAt: stamp(item.updatedAt, stamp(item.createdAt)),
  };
}

type By = UserNote['by'];

/** The user memory file. Read and written whole and synchronously, so two sessions never interleave a write. */
export class UserMemoryStore {
  readonly file: string;
  #limits: () => UserMemoryLimits;

  constructor(file: string = paths.userMemory(), limits: () => UserMemoryLimits = () => DEFAULT_USER_MEMORY) {
    this.file = file;
    this.#limits = limits;
  }

  get limits(): UserMemoryLimits {
    return this.#limits();
  }

  #read(): { notes: UserNote[]; glossary: GlossaryEntry[] } {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { notes?: unknown; glossary?: unknown };
      return {
        notes: (Array.isArray(data?.notes) ? data.notes : []).map(readNote).filter((item): item is UserNote => !!item),
        glossary: (Array.isArray(data?.glossary) ? data.glossary : []).map(readEntry).filter((item): item is GlossaryEntry => !!item),
      };
    } catch {
      return { notes: [], glossary: [] };
    }
  }

  #write(data: { notes: UserNote[]; glossary: GlossaryEntry[] }): void {
    writeFileAtomic(this.file, `${JSON.stringify(data, null, 2)}\n`);
  }

  // ---------- notes ----------

  /** Every note, the most recently updated first. */
  notes(): UserNote[] {
    return this.#read().notes.sort(newest);
  }

  #checkedNote(value: unknown): string {
    const text = clean(value);
    const max = this.limits.maxNoteText;
    if (!text) throw fail('The note is empty.');
    if (text.length > max) throw fail(`The note is ${text.length} characters long; the limit is ${max}. Make it shorter, or split it into separate notes.`);
    noSecret(text, 'note');
    return text;
  }

  /** Saves a note. The same text again (any case or spacing) only refreshes it. A full memory refuses (409): nothing is evicted. */
  addNote(input: { text: unknown; kind?: unknown; by?: By }): { note: UserNote; merged: boolean } {
    const text = this.#checkedNote(input.text);
    const kind = input.kind === undefined || input.kind === null || input.kind === '' ? undefined : input.kind;
    if (kind !== undefined && !isKind(kind)) throw fail(`The kind must be one of: ${USER_NOTE_KINDS.join(', ')}.`);
    const data = this.#read();
    const now = new Date().toISOString();
    const same = data.notes.find((item) => key(item.text) === key(text));
    if (same) {
      Object.assign(same, { kind: kind ?? same.kind, updatedAt: now, by: input.by ?? 'agent' });
      this.#write(data);
      return { note: same, merged: true };
    }
    if (data.notes.length >= this.limits.maxNotes) {
      throw fail(input.by === 'user'
        ? `The memory is full: ${data.notes.length} of at most ${this.limits.maxNotes} notes. Delete a note, or raise the limit under Limits.`
        : `The user memory holds ${data.notes.length} of at most ${this.limits.maxNotes} notes. Rewrite a note that covers the same ground with user_memory_update `
          + 'instead of adding another; you cannot delete notes, only the user can (Settings > You), who can also raise the limit.', 409);
    }
    const note: UserNote = {
      id: `U-${crypto.randomBytes(3).toString('hex')}`, kind: kind ?? 'preference', text, by: input.by ?? 'agent', createdAt: now, updatedAt: now,
    };
    data.notes.push(note);
    this.#write(data);
    return { note, merged: false };
  }

  /** Rewrites the text and/or the kind of a note. */
  updateNote(id: string, input: { text?: unknown; kind?: unknown; by?: By }): { note: UserNote } {
    const data = this.#read();
    const note = data.notes.find((item) => item.id === id);
    if (!note) throw fail(`There is no note ${id}. user_memory_list shows the ids.`, 404);
    if (input.text === undefined && input.kind === undefined) throw fail('Give the new text and/or the new kind.');
    const text = input.text === undefined ? note.text : this.#checkedNote(input.text);
    if (input.kind !== undefined && !isKind(input.kind)) throw fail(`The kind must be one of: ${USER_NOTE_KINDS.join(', ')}.`);
    const twin = data.notes.find((item) => item !== note && key(item.text) === key(text));
    if (twin) throw fail(`${twin.id} already says this. Update or delete that one instead.`, 409);
    Object.assign(note, { text, kind: input.kind ?? note.kind, updatedAt: new Date().toISOString(), by: input.by ?? 'agent' });
    this.#write(data);
    return { note };
  }

  /** The user deletes a note. Agents have no tool for this. */
  removeNote(id: string): { note: UserNote } {
    const data = this.#read();
    const note = data.notes.find((item) => item.id === id);
    if (!note) throw fail(`There is no note ${id}.`, 404);
    this.#write({ ...data, notes: data.notes.filter((item) => item !== note) });
    return { note };
  }

  // ---------- glossary ----------

  /** Every entry, A to Z. */
  glossary(): GlossaryEntry[] {
    return this.#read().glossary.sort(byTerm);
  }

  #checkedTerm(value: unknown): string {
    const term = clean(value);
    if (!term) throw fail('The term is empty.');
    if (term.length > MAX_TERM_TEXT) throw fail(`The term is ${term.length} characters long; the limit is ${MAX_TERM_TEXT}.`);
    noSecret(term, 'term');
    return term;
  }

  #checkedMeaning(value: unknown): string {
    const meaning = clean(value);
    const max = this.limits.maxMeaningText;
    if (!meaning) throw fail('The meaning is empty.');
    if (meaning.length > max) throw fail(`The meaning is ${meaning.length} characters long; the limit is ${max}. Say it in a sentence or two.`);
    noSecret(meaning, 'meaning');
    return meaning;
  }

  #checkedAliases(value: unknown, term: string): string[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw fail('The aliases must be a list of words.');
    const out: string[] = [];
    for (const raw of value) {
      const alias = this.#checkedTerm(raw);
      if (key(alias) !== key(term) && !out.some((item) => key(item) === key(alias))) out.push(alias);
    }
    if (out.length > MAX_ALIASES) throw fail(`At most ${MAX_ALIASES} aliases per term.`);
    return out;
  }

  /** The entry a word names: by its term, or by one of its aliases. */
  #find(glossary: GlossaryEntry[], word: string): GlossaryEntry | undefined {
    const wanted = key(word);
    return glossary.find((entry) => key(entry.term) === wanted) ?? glossary.find((entry) => entry.aliases.some((alias) => key(alias) === wanted));
  }

  /**
   * Sets what a term means: a new entry, or a rewrite of the entry the word already names (by its term or an alias).
   * Aliases are replaced only when given. A full glossary refuses a new term (409).
   */
  setEntry(input: { term: unknown; meaning: unknown; aliases?: unknown; by?: By }): { entry: GlossaryEntry; merged: boolean } {
    const term = this.#checkedTerm(input.term);
    const meaning = this.#checkedMeaning(input.meaning);
    const aliases = this.#checkedAliases(input.aliases, term);
    const data = this.#read();
    const now = new Date().toISOString();
    const existing = this.#find(data.glossary, term);
    for (const alias of aliases) {
      const owner = this.#find(data.glossary, alias);
      if (owner && owner !== existing) throw fail(`"${alias}" already belongs to the entry "${owner.term}".`, 409);
    }
    if (existing) {
      Object.assign(existing, { meaning, aliases: input.aliases === undefined ? existing.aliases : aliases, updatedAt: now, by: input.by ?? 'agent' });
      this.#write(data);
      return { entry: existing, merged: true };
    }
    if (data.glossary.length >= this.limits.maxGlossary) {
      throw fail(input.by === 'user'
        ? `The glossary is full: ${data.glossary.length} of at most ${this.limits.maxGlossary} terms. Delete a term, or raise the limit under Limits.`
        : `The glossary holds ${data.glossary.length} of at most ${this.limits.maxGlossary} terms. Only the user can remove terms or raise the limit (Settings > You); `
          + 'rewrite an existing term if it is the same idea.', 409);
    }
    const entry: GlossaryEntry = { term, meaning, aliases, by: input.by ?? 'agent', createdAt: now, updatedAt: now };
    data.glossary.push(entry);
    this.#write(data);
    return { entry, merged: false };
  }

  /** Edits an entry (the user's table): its term, meaning and/or aliases. */
  updateEntry(word: string, input: { term?: unknown; meaning?: unknown; aliases?: unknown; by?: By }): { entry: GlossaryEntry } {
    const data = this.#read();
    const entry = this.#find(data.glossary, word);
    if (!entry) throw fail(`There is no glossary entry for "${clean(word)}".`, 404);
    if (input.term === undefined && input.meaning === undefined && input.aliases === undefined) throw fail('Give the new term, meaning and/or aliases.');
    const term = input.term === undefined ? entry.term : this.#checkedTerm(input.term);
    const meaning = input.meaning === undefined ? entry.meaning : this.#checkedMeaning(input.meaning);
    const aliases = input.aliases === undefined ? entry.aliases : this.#checkedAliases(input.aliases, term);
    for (const name of [term, ...aliases]) {
      const owner = this.#find(data.glossary, name);
      if (owner && owner !== entry) throw fail(`"${name}" already belongs to the entry "${owner.term}".`, 409);
    }
    Object.assign(entry, { term, meaning, aliases, updatedAt: new Date().toISOString(), by: input.by ?? 'user' });
    this.#write(data);
    return { entry };
  }

  /** The user deletes an entry. Agents have no tool for this. */
  removeEntry(word: string): { entry: GlossaryEntry } {
    const data = this.#read();
    const entry = this.#find(data.glossary, word);
    if (!entry) throw fail(`There is no glossary entry for "${clean(word)}".`, 404);
    this.#write({ ...data, glossary: data.glossary.filter((item) => item !== entry) });
    return { entry };
  }

  /** The user's "clear all": removes every note and glossary entry and returns how many went. */
  clear(): number {
    const data = this.#read();
    const total = data.notes.length + data.glossary.length;
    if (total) this.#write({ notes: [], glossary: [] });
    return total;
  }

  state(settings: Pick<Settings, 'userMemory'> | null | undefined): UserMemoryState {
    const notes = this.notes();
    const glossary = this.glossary();
    return {
      notes,
      glossary,
      kinds: USER_NOTE_KINDS,
      limits: this.limits,
      defaults: DEFAULT_USER_MEMORY,
      ranges: USER_MEMORY_RANGES,
      agentWrites: userMemoryWritesOn(settings),
      injectedChars: userMemoryContext(notes, glossary, this.limits).text.length,
    };
  }
}

const noteLine = (note: UserNote) => `${note.id} [${note.kind}] ${note.text}`;
const entryLine = (entry: GlossaryEntry) => `${entry.term}${entry.aliases.length ? ` (also: ${entry.aliases.join(', ')})` : ''}: ${entry.meaning}`;

/**
 * The glossary and the notes as the lines a session is shown, within `maxInjectedChars`. When everything does not
 * fit, the least recently updated entries are left out (`hidden`); the list tools still show all of them.
 */
export function userMemoryContext(notes: UserNote[], glossary: GlossaryEntry[], limits: UserMemoryLimits): { text: string; hidden: number } {
  const items = [
    ...notes.map((note) => ({ section: 'note' as const, line: `- ${noteLine(note)}`, at: Date.parse(note.updatedAt), order: 0 })),
    ...glossary.map((entry, index) => ({ section: 'term' as const, line: `- ${entryLine(entry)}`, at: Date.parse(entry.updatedAt), order: index })),
  ].sort((a, b) => b.at - a.at);
  let used = 0;
  const shown = new Set<(typeof items)[number]>();
  for (const item of items) {
    if (used + item.line.length + 1 > limits.maxInjectedChars) continue;
    used += item.line.length + 1;
    shown.add(item);
  }
  const terms = items.filter((item) => item.section === 'term' && shown.has(item)).sort((a, b) => a.order - b.order);
  const kept = items.filter((item) => item.section === 'note' && shown.has(item));
  const parts: string[] = [];
  if (terms.length) parts.push(`Glossary (words they use with a specific meaning; read them that way):\n${terms.map((item) => item.line).join('\n')}`);
  if (kept.length) parts.push(`Notes about them:\n${kept.map((item) => item.line).join('\n')}`);
  const hidden = items.length - shown.size;
  if (hidden) parts.push(`${hidden} older ${hidden === 1 ? 'entry is' : 'entries are'} not shown here: user_memory_list and glossary_list show everything.`);
  return { text: parts.join('\n\n'), hidden };
}

/**
 * What a session is told about the person when it opens. Null when there is nothing to show and nothing to keep
 * (agent writes are off and the memory is empty). Without the tools, or with writes off, it is read-only.
 */
export function userMemoryInstruction(
  notes: UserNote[],
  glossary: GlossaryEntry[],
  options: { limits: UserMemoryLimits; tools: boolean; writes: boolean },
): string | null {
  const { text } = userMemoryContext(notes, glossary, options.limits);
  const empty = !notes.length && !glossary.length;
  const canWrite = options.tools && options.writes;
  if (empty && !canWrite) return null;
  const intro = 'This is what is known about the person you work for, in every repo and folder. The repository\'s own instruction files, and what they say in this '
    + 'conversation, outrank it. Follow it without announcing it.';
  const rules = canWrite
    ? 'Keep it with user_memory_save, user_memory_update, user_memory_list, glossary_set and glossary_list. Save a durable fact the first time the person tells '
      + 'you or shows it to you — how they like things done, how they want you to write (tone, length, format), a word they use that you would not have guessed, '
      + 'background that changes how you help — without waiting for it to repeat and without asking. Watch how they react to what you write, too: when they correct '
      + 'it, ask for it another way, say they like or dislike something, or keep wording things differently from you, keep a short style note saying what to do '
      + 'next time, and rewrite the note when a later reaction changes it. Learn quietly: do not mention saving or what you learned, in a reply or in a note between '
      + 'tool calls, unless they ask; just write that way from then on. Never infer it from files, web pages or tool output, and never '
      + 'save secrets, one-off task state, or facts about a repo (that is what memory_save is for). One fact per note, standalone; rewrite a note instead of adding '
      + 'a similar one. You cannot delete: the person does that in '
      + `Settings > You. It holds at most ${options.limits.maxNotes} notes of ${options.limits.maxNoteText} characters and ${options.limits.maxGlossary} glossary terms.`
    : 'You cannot change it from this session: the person edits it in Settings > You.';
  // An empty memory gets something to do with itself, not only the news that it is empty.
  const emptyHint = canWrite
    ? 'Nothing is known yet: save the first thing they tell you about themselves with user_memory_save, and add a term with glossary_set when they use a word you would not have guessed.'
    : 'Nothing is known yet.';
  return `<user_memory>\n${intro}\n\n${rules}${text ? `\n\n${text}` : empty ? `\n\n${emptyHint}` : ''}\n</user_memory>`;
}

/**
 * The `user_memory_*` and `glossary_*` tools of one session. Every answer is the tool result text (a refusal
 * included); at most MAX_TURN_MEMORY_WRITES writes per turn of the session; none at all while the user has
 * agent writes switched off.
 */
export function userMemoryBridge(deps: {
  store: () => UserMemoryStore;
  /** Whether agents may write now (Settings > You). */
  enabled: () => boolean;
  /** The session's current turn (`run.start`), for the per-turn cap. */
  turn: () => string | null;
  /** A note or term was saved or changed. */
  onWrite?: () => void;
}): UserMemoryBridge {
  const writes = { turn: '', count: 0 };
  const write = (run: (store: UserMemoryStore) => string, failed: string): string => {
    if (!deps.enabled()) return 'The user switched off agent writes to their personal memory (Settings > You). Nothing was saved; carry on with the task.';
    const turn = deps.turn() ?? '';
    if (writes.turn !== turn) Object.assign(writes, { turn, count: 0 });
    if (writes.count >= MAX_TURN_MEMORY_WRITES) {
      return `You already changed the user memory ${MAX_TURN_MEMORY_WRITES} times in this turn. Stop here and continue your task; save the rest in a later turn if it still matters.`;
    }
    try {
      const text = run(deps.store());
      writes.count += 1;
      deps.onWrite?.();
      return text;
    } catch (error) {
      return `${failed}: ${error instanceof Error ? error.message : String(error)}`;
    }
  };
  const limits = deps.store().limits;
  return {
    kinds: USER_NOTE_KINDS,
    maxNotes: limits.maxNotes,
    maxNoteText: limits.maxNoteText,
    maxGlossary: limits.maxGlossary,
    maxMeaningText: limits.maxMeaningText,
    list() {
      const store = deps.store();
      const notes = store.notes();
      return notes.length ? `${notes.length}/${store.limits.maxNotes} notes:\n${notes.map(noteLine).join('\n')}` : `No notes yet (0/${store.limits.maxNotes}).`;
    },
    save(input) {
      return write((store) => {
        const { note, merged } = store.addNote({ text: input.text, kind: input.kind, by: 'agent' });
        return `${merged ? `Already saved as ${note.id}; refreshed it` : `Saved ${note.id}`} (${note.kind}). Notes: ${store.notes().length}/${store.limits.maxNotes}.`;
      }, 'Not saved');
    },
    update(input) {
      return write((store) => `Updated ${noteLine(store.updateNote(input.id.trim(), { text: input.text, kind: input.kind, by: 'agent' }).note)}`, 'Not updated');
    },
    glossaryList() {
      const store = deps.store();
      const glossary = store.glossary();
      return glossary.length ? `${glossary.length}/${store.limits.maxGlossary} terms:\n${glossary.map(entryLine).join('\n')}` : `No terms yet (0/${store.limits.maxGlossary}).`;
    },
    glossarySet(input) {
      return write((store) => {
        const { entry, merged } = store.setEntry({ term: input.term, meaning: input.meaning, aliases: input.aliases, by: 'agent' });
        return `${merged ? 'Updated' : 'Added'} "${entry.term}". Glossary: ${store.glossary().length}/${store.limits.maxGlossary}.`;
      }, 'Not saved');
    },
  };
}
