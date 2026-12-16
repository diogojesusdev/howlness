import type { ChangeReviewDoc } from '@howlness/protocol';

/**
 * What the review reader shows for a review file, instead of its raw name. A Code review run writes
 * `<repo>-YYYYMMDD-HHMM-<kind>.md` (a per-repo review, or `delta-…` for the incremental one over every repo); a name that
 * does not follow that falls back to itself, so nothing is ever hidden.
 */

export type ReviewKind = 'delta' | 'full' | 'other';

export interface ReviewEntry {
  doc: ChangeReviewDoc;
  kind: ReviewKind;
  /** The primary label: "Delta review", the repo, or the file name without `.md` when it does not parse. */
  title: string;
  /** What the title is about: "All repos" for a delta review, "Full review" for a repo's, empty otherwise. */
  subtitle: string;
  /** "Today 17:30", "Yesterday 14:30", "4 Dec 10:53"; empty when no time is known. */
  when: string;
  /** The time in full, for a tooltip. */
  whenFull: string;
  /** When the review was written (ms), or null. Orders the list. */
  ms: number | null;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const NAME = /^(.+?)-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(?:-([\w-]+))?$/;

const pad = (value: number) => String(value).padStart(2, '0');
const withoutExtension = (name: string) => name.replace(/\.md$/i, '');

/** The parts of a review file name, or null when it is not `<repo>-YYYYMMDD-HHMM[-kind]`. The stamp is local time. */
export function parseReviewName(name: string): { repo: string; stamp: Date; kind: string } | null {
  const match = NAME.exec(withoutExtension(name));
  if (!match) return null;
  const [, repo, year, month, day, hour, minute, kind] = match;
  const stamp = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute));
  const valid = stamp.getFullYear() === Number(year) && stamp.getMonth() === Number(month) - 1 && stamp.getDate() === Number(day)
    && stamp.getHours() === Number(hour) && stamp.getMinutes() === Number(minute);
  return valid ? { repo: repo!, stamp, kind: kind ?? '' } : null;
}

const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** "Today 17:30", "Yesterday 14:30", "4 Dec 10:53", and with the year when it is not this one. */
export function reviewWhen(date: Date, now: Date = new Date()): string {
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const days = Math.round((dayStart(now) - dayStart(date)) / 86_400_000);
  if (days === 0) return `Today ${clock}`;
  if (days === 1) return `Yesterday ${clock}`;
  const year = date.getFullYear() === now.getFullYear() ? '' : ` ${date.getFullYear()}`;
  return `${date.getDate()} ${MONTHS[date.getMonth()]}${year} ${clock}`;
}

/** The entry for one file: its mtime says when it was written, the stamp in its name is the fallback. */
export function describeReview(doc: ChangeReviewDoc, now: Date = new Date()): ReviewEntry {
  const parsed = parseReviewName(doc.name);
  const written = Date.parse(doc.at);
  const date = Number.isFinite(written) ? new Date(written) : parsed?.stamp ?? null;
  const base = {
    doc,
    when: date ? reviewWhen(date, now) : '',
    whenFull: date ? date.toLocaleString() : '',
    ms: date ? date.getTime() : null,
  };
  if (!parsed) return { ...base, kind: 'other', title: doc.repo || withoutExtension(doc.name), subtitle: '' };
  if (parsed.repo.toLowerCase() === 'delta') return { ...base, kind: 'delta', title: 'Delta review', subtitle: 'All repos' };
  return { ...base, kind: 'full', title: parsed.repo, subtitle: 'Full review' };
}

/** Newest first; a file with no known time goes last, and equal times keep a stable order by name. */
export function orderReviews(docs: ChangeReviewDoc[], now: Date = new Date()): ReviewEntry[] {
  return docs
    .map((doc) => describeReview(doc, now))
    .sort((a, b) => (b.ms ?? -Infinity) - (a.ms ?? -Infinity) || a.doc.name.localeCompare(b.doc.name));
}

/**
 * The newest `recent` reviews stay in view, the rest go behind "Older". A single older review is not worth a
 * disclosure, so it stays in view too.
 */
export function splitReviews(entries: ReviewEntry[], recent = 4): { recent: ReviewEntry[]; older: ReviewEntry[] } {
  if (entries.length <= recent + 1) return { recent: entries, older: [] };
  return { recent: entries.slice(0, recent), older: entries.slice(recent) };
}

/** The entry `by` places away from the one named `from`, clamped to the list; the first one when `from` is not in it. */
export function stepReview(entries: ReviewEntry[], from: string | null, by: number): ReviewEntry | null {
  if (!entries.length) return null;
  const index = entries.findIndex((entry) => entry.doc.name === from);
  if (index < 0) return entries[0]!;
  return entries[Math.max(0, Math.min(entries.length - 1, index + by))]!;
}
