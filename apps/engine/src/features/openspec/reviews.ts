import fs from 'node:fs/promises';
import path from 'node:path';
import type { ChangeReviewDoc, ChangeReviewRun, ChangeReviews, ChangeReviewText, ReviewCodeState } from '@howlness/protocol';
import { reportWriter, runForRepo, runOfReview } from './codeState.js';
import { CHANGE_SLACK_MS } from './checks.js';
import { sameRepo } from '../../env/localenv.js';

/**
 * The check documents of a change (Phase 5.5, port of the legacy tool's
 * `codeReviews.js`): a Checks run (ADR-0088) writes one combined report, `checks-YYYYMMDD-HHMM.md`, into
 * `{review folder}` = `<dataDir>/openspec/reviews/<scope>/<change>`; older Code review runs wrote one Markdown file per
 * target repo there, and older E2E Validation runs a single `e2e.md`.
 * They are not files of any repo and are never committed; the panel lists
 * them, opens them, and marks one out of date when the code of its repo
 * changed after it was written (the Checks strip's rule and slack).
 */

const MAX_LISTED = 50;
const MAX_BYTES = 2 * 1024 * 1024;
const NAME = /^[\w.-]+\.md$/i;

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

/** A place whose code changed at `ms` (a target repo, or the store folder). */
export interface CodeReadingLike {
  name: string;
  ms: number | null;
}

/** The repo a review file is about: its name without `.md`. */
export const reviewRepo = (name: string): string => name.replace(/\.md$/i, '');

/** The review file name for a repo: `acme/widgets` → `widgets.md` (what the Code review prompt asks for). */
export const reviewFileName = (repo: string): string => `${(repo.split('/').pop() ?? repo).replace(/[^\w.-]+/g, '-') || 'review'}.md`;

/**
 * Whether a review is out of date: the code of its repo (matched by name; any
 * place when none matches) changed more than the slack after it was written.
 */
export function reviewStaleness(repo: string, writtenMs: number, readings: CodeReadingLike[]): { stale: boolean; changedAt: number | null; sources: string[] } {
  const known = readings.filter((reading) => reading.ms !== null);
  const own = known.filter((reading) => sameRepo(repo, reading.name) || sameRepo(reading.name, repo));
  const places = own.length ? own : known;
  const later = places.filter((reading) => reading.ms! > writtenMs + CHANGE_SLACK_MS);
  const changedAt = places.reduce<number | null>((max, reading) => (max === null || reading.ms! > max ? reading.ms : max), null);
  return { stale: later.length > 0, changedAt, sources: later.map((reading) => reading.name) };
}

/**
 * The reviews in a folder, newest first, with their staleness and, when the app saw the run start, the code it
 * started on (`runs`, from `readRuns`). `code` is where each repo stands now.
 */
export async function listReviews(change: string, folder: string, readings: CodeReadingLike[], runs: ChangeReviewRun[] = [], code: ReviewCodeState[] = []): Promise<ChangeReviews> {
  let names: string[];
  try {
    names = (await fs.readdir(folder)).filter((name) => NAME.test(name));
  } catch {
    return { change, folder, reviews: [], code };
  }
  const stats = await Promise.all(names.map((name) => fs.stat(path.join(folder, name)).then((stat) => (stat.isFile() ? { name, stat } : null), () => null)));
  const reviews: ChangeReviewDoc[] = stats
    .filter((item): item is NonNullable<typeof item> => !!item)
    .map(({ name, stat }) => {
      const repo = reviewRepo(name);
      const state = reviewStaleness(repo, stat.mtimeMs, readings);
      const run = runs.find((item) => item.report === name) ?? runOfReview(runs, stat.mtimeMs, undefined, reportWriter(name));
      return {
        name,
        repo,
        at: stat.mtime.toISOString(),
        size: stat.size,
        stale: state.stale,
        changedAt: state.changedAt === null ? null : new Date(state.changedAt).toISOString(),
        sources: state.sources,
        run: run ? runForRepo(run, repo) : null,
      };
    })
    .sort((a, b) => b.at.localeCompare(a.at) || a.name.localeCompare(b.name))
    .slice(0, MAX_LISTED);
  return { change, folder, reviews, code };
}

/** One review's text; 400 for a bad name, 404 when missing, 413 when too large. */
export async function readReview(folder: string, name: unknown): Promise<ChangeReviewText> {
  const file = String(name ?? '');
  if (!NAME.test(file)) throw fail('Invalid review file name');
  const full = path.join(folder, file);
  let stat;
  try {
    stat = await fs.stat(full);
  } catch {
    throw fail('There is no such code review', 404);
  }
  if (!stat.isFile()) throw fail('There is no such code review', 404);
  if (stat.size > MAX_BYTES) throw fail('The review file is too large to show', 413);
  return { name: file, at: stat.mtime.toISOString(), text: await fs.readFile(full, 'utf8') };
}
