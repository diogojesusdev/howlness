import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ChangeFiles, HumanSummaryState } from '@howlness/protocol';
import type { StageDef } from './stages.js';

/**
 * The human summary of a change (Phase 4.6, from MAI Workstation's
 * `humanSummary.js` without the Figma part). A "Summary" action starts a
 * tagged session that writes `summary.md` in the change folder with the
 * builtin `openspec-human-summary` skill, so it shows next to the artifacts
 * and travels with the change (MAI kept it in its own state folder; here the
 * folder is the store, and a summary a reviewer can open in the PR is the point).
 *
 * The prompt hands the agent a hash of what the summary is written from (the
 * change's artifacts and the main specs its delta specs change) and asks it to
 * end the file with `<!-- sources: <hash> -->`. When the artifacts change, the
 * hash differs and the summary is shown as out of date.
 */

export const SUMMARY_FILE = 'summary.md';
export const SUMMARY_SKILL = 'openspec-human-summary';
const SOURCE_EXT = /\.(md|ya?ml)$/i;
const MARKER = /<!--\s*sources:\s*([0-9a-f]{16})\s*-->/i;

export const SUMMARY_STAGE: StageDef = {
  name: 'Summary',
  step: 'Propose',
  kind: 'extra',
  words: ['human-summary'],
  own: SUMMARY_SKILL,
  tier: 'normal',
  icon: '📝',
  task: 'Write the human summary of {change}: one Markdown file, openspec/changes/{change}/summary.md, that tells a reader what the change does, what it affects and what is left, '
    + 'without reading every artifact. Read the change\'s artifacts, the main specs its delta specs change, and openspec/config.yaml.\n'
    + 'Write only that file: do not change the artifacts, the specs or any code. Replace an earlier summary.md of this change.\n'
    + 'End the file with this exact line, so the app can tell when the artifacts change after it: `<!-- sources: {summary sources} -->`',
  context: 'The summary is openspec/changes/{change}/summary.md, written from the artifacts next to it. Update it to what they say now, and end it with the line `<!-- sources: {summary sources} -->`.',
};

/** The files the summary is written from: the change's Markdown and YAML (not the summary) and the main specs of its delta specs. */
export function summarySources(root: string, files: Pick<ChangeFiles, 'path' | 'documents' | 'deltas'>): Array<{ path: string; text: string }> {
  const own = files.documents
    .filter((doc) => SOURCE_EXT.test(doc.name) && doc.name !== SUMMARY_FILE)
    .map((doc) => ({ path: doc.path, text: doc.text }));
  const capabilities = [...new Set(files.deltas.filter((delta) => delta.hasMain).map((delta) => delta.capability))].sort();
  const living: Array<{ path: string; text: string }> = [];
  for (const capability of capabilities) {
    const rel = `openspec/specs/${capability}/spec.md`;
    try {
      living.push({ path: rel, text: fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8') });
    } catch {
      // the main spec went away meanwhile
    }
  }
  return [...own, ...living];
}

/** A short hash of the sources (line endings ignored, so a checkout on another OS gives the same hash). */
export function summaryHash(sources: Array<{ path: string; text: string }>): string {
  const hash = crypto.createHash('sha1');
  for (const file of [...sources].sort((a, b) => a.path.localeCompare(b.path))) hash.update(`${file.path}\0${file.text.replace(/\r\n?/g, '\n')}\0`);
  return hash.digest('hex').slice(0, 16);
}

/** The `sources:` hash a summary ends with, or null. */
export const summaryMarker = (text: string): string | null => MARKER.exec(text)?.[1]?.toLowerCase() ?? null;

/** Whether the change has a summary and whether it is out of date (no marker counts as out of date). */
export function summaryState(root: string, files: Pick<ChangeFiles, 'path' | 'documents' | 'deltas'>): HumanSummaryState {
  const sourceHash = summaryHash(summarySources(root, files));
  const doc = files.documents.find((item) => item.name === SUMMARY_FILE);
  return {
    path: `${files.path}/${SUMMARY_FILE}`,
    exists: !!doc,
    stale: !!doc && summaryMarker(doc.text) !== sourceHash,
    sourceHash,
  };
}
