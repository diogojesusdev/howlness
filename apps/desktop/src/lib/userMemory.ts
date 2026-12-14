import type { UserMemoryState, UserNoteKind } from '@howlness/protocol';
import { api } from './api';
import { store } from './store.svelte';

/**
 * What the agents know about the user (user-memory.ts in the engine): notes and a glossary shared by every folder.
 * Settings > You reads and edits it; the limits and the agent-writes switch are `settings.userMemory`.
 */

const base = '/api/user-memory';
const term = (value: string) => encodeURIComponent(value);

export const fetchUserMemory = () => api.get<UserMemoryState>(base);

export const addUserNote = (text: string, kind: UserNoteKind) => api.post<UserMemoryState>(`${base}/notes`, { text, kind });

export const updateUserNote = (id: string, patch: { text?: string; kind?: UserNoteKind }) =>
  api.put<UserMemoryState>(`${base}/notes/${term(id)}`, patch);

export const deleteUserNote = (id: string) => api.del<UserMemoryState>(`${base}/notes/${term(id)}`);

/** A new term, or the meaning of an existing one rewritten. */
export const setGlossaryEntry = (entry: { term: string; meaning: string; aliases?: string[] }) =>
  api.post<UserMemoryState>(`${base}/glossary`, entry);

export const updateGlossaryEntry = (word: string, patch: { term?: string; meaning?: string; aliases?: string[] }) =>
  api.put<UserMemoryState>(`${base}/glossary/${term(word)}`, patch);

export const deleteGlossaryEntry = (word: string) => api.del<UserMemoryState>(`${base}/glossary/${term(word)}`);

export const clearUserMemory = () => api.del<UserMemoryState>(base);

/** Comma-separated aliases as the table shows and edits them. */
export const parseAliases = (text: string): string[] => text.split(',').map((alias) => alias.trim()).filter(Boolean);

/** `reload` runs once per burst of writes, whoever made them (this window or a session). */
export function onUserMemoryChanged(reload: () => void, delayMs = 300): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = store.onEvent((event) => {
    if (event.type !== 'user_memory.changed') return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      reload();
    }, delayMs);
  });
  return () => {
    if (timer) clearTimeout(timer);
    unsubscribe();
  };
}
