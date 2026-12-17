/**
 * The find over the memory lists: the folder's agent memory, the user's notes and the glossary. One rule for all three,
 * so the field behaves the same wherever the reader types into it — a plain, case-insensitive "every word of the query
 * appears somewhere in the entry", which matches what a reader expects from a search box and needs no index.
 */

/** Every word of the query appears in one of the entry's fields, case aside; an empty query matches everything. */
export function matchesFind(fields: ReadonlyArray<string | null | undefined>, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fields.filter((field): field is string => !!field).join('\n').toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/** Who wrote an entry, as the row says it: a reader who types "agent" finds what an agent wrote. */
const author = (by: 'agent' | 'user') => (by === 'user' ? 'You' : 'Agent');

/** Notes match on what they say, the kind they are filed under and who wrote them. */
export function filterNotes<T extends { text: string; by: 'agent' | 'user'; kind?: string | null }>(notes: readonly T[], query: string): T[] {
  return notes.filter((note) => matchesFind([note.text, note.kind ?? null, author(note.by)], query));
}

/** A glossary term matches on the term itself, its meaning and its other spellings. */
export function filterGlossary<T extends { term: string; meaning: string; aliases: readonly string[]; by: 'agent' | 'user' }>(entries: readonly T[], query: string): T[] {
  return entries.filter((entry) => matchesFind([entry.term, entry.meaning, ...entry.aliases, author(entry.by)], query));
}
