import {
  countFindings,
  formatCombinedReport,
  STATUS_LABEL,
  type CheckCounts,
  type CheckRunEntry,
  type CheckSection,
  type CheckStatus,
  type TimelineItem,
} from '@howlness/protocol';
import type { CheckSpec } from './catalog.js';
import { parseCheckAnswer } from './report.js';

/**
 * The parallel checks run (`run_checks`, ADR-0090): every picked check as its own read-only sub-agent, at most three at
 * a time (the sub-agent cap of a session), then one combined report with a section per check. The flow is pure over a
 * host that spawns the sub-agents, persists the run card and saves the report, so it is unit-testable without a model.
 */
export type CheckRunItem = Extract<TimelineItem, { kind: 'check-run' }>;

export const MAX_PARALLEL_CHECKS = 3;
/** How long a check waits before asking again when the session's sub-agent slots are all taken. */
export const BUSY_RETRY_MS = 3_000;
/** The standalone outcome text carries the report up to this size; the saved copy is always whole. */
export const MAX_RESULT_CHARS = 30_000;

export interface CheckSpawnOutcome {
  ok: boolean;
  text: string;
  childId?: string;
  costUsd?: number;
  stopped?: boolean;
  /** Not started because every sub-agent slot of the session is taken: the runner waits and asks again. */
  busy?: boolean;
}

/** Where the combined report was kept. */
export interface SavedReport {
  artifactId?: string;
  path?: string;
  name?: string;
  title?: string;
  /** How a reader reaches it, for the tool result and the hand-off ("artifact …", a file path). */
  where: string;
}

export interface CheckRunPlan {
  label: string;
  checks: CheckSpec[];
  provenance: string[];
  /** Keep the combined report (a Workspace artifact, or a file in an OpenSpec change's review folder). */
  save(report: string, sections: CheckSection[]): Promise<SavedReport | null>;
}

export interface CheckRunHost {
  now(): string;
  /** Persist and publish the run card after every change. */
  update(item: CheckRunItem): void;
  /** Start one check's sub-agent and wait for its answer; `onStart` gets its session id as soon as it exists. */
  spawn(check: CheckSpec, signal: AbortSignal, onStart: (childId: string) => void): Promise<CheckSpawnOutcome>;
  wait(ms: number, signal: AbortSignal): Promise<void>;
}

export interface CheckRunOutcome {
  item: CheckRunItem;
  report: string;
  sections: CheckSection[];
  text: string;
}

const EMPTY: CheckCounts = { high: 0, medium: 0, low: 0 };

/** The first sentence or line of a text, for a row of the card. */
const firstLine = (text: string): string => {
  const line = text.split(/\r?\n/).map((item) => item.trim()).find(Boolean) ?? '';
  return line.length > 200 ? `${line.slice(0, 199)}…` : line;
};

/** The card's entries before anything ran. */
export const initialEntries = (checks: readonly CheckSpec[]): CheckRunEntry[] =>
  checks.map((check) => ({ id: check.id, name: check.name, icon: check.icon, state: 'queued' }));

export async function executeCheckRun(initial: CheckRunItem, plan: CheckRunPlan, host: CheckRunHost, signal: AbortSignal): Promise<CheckRunOutcome> {
  let item: CheckRunItem = { ...initial, checks: initial.checks.length ? initial.checks : initialEntries(plan.checks) };
  const results = new Map<string, { section: Omit<CheckSection, 'body' | 'counts'> & { raw?: string }; costUsd: number }>();
  const setEntry = (id: string, patch: Partial<CheckRunEntry>) => {
    item = { ...item, checks: item.checks.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)) };
    host.update(item);
  };

  const runOne = async (check: CheckSpec): Promise<void> => {
    const base = { id: check.id, name: check.name, icon: check.icon };
    let outcome: CheckSpawnOutcome | null = null;
    while (!signal.aborted) {
      outcome = await host.spawn(check, signal, (childId) => setEntry(check.id, { state: 'running', childId }));
      if (!outcome.busy) break;
      await host.wait(BUSY_RETRY_MS, signal);
    }
    if (!outcome || outcome.busy || signal.aborted && !outcome.childId) {
      results.set(check.id, { section: { ...base, status: 'stopped', summary: 'Stopped before it started.', verdict: null, findings: [], notVerified: '' }, costUsd: 0 });
      setEntry(check.id, { state: 'stopped', status: 'stopped', summary: 'Stopped before it started.' });
      return;
    }
    const costUsd = outcome.costUsd ?? 0;
    if (outcome.stopped || (signal.aborted && !outcome.ok)) {
      const summary = 'Stopped before it answered.';
      results.set(check.id, { section: { ...base, status: 'stopped', summary, verdict: null, findings: [], notVerified: '', raw: outcome.text }, costUsd });
      setEntry(check.id, { state: 'stopped', status: 'stopped', summary, costUsd });
      return;
    }
    if (!outcome.ok) {
      const summary = firstLine(outcome.text) || 'The check failed.';
      results.set(check.id, { section: { ...base, status: 'error', summary, verdict: null, findings: [], notVerified: '', raw: outcome.text }, costUsd });
      setEntry(check.id, { state: 'failed', status: 'error', summary, costUsd });
      return;
    }
    const answer = parseCheckAnswer(outcome.text);
    const summary = answer.summary || (answer.status === 'unknown' ? 'Its answer had no STATUS block; the report keeps it whole.' : '');
    results.set(check.id, { section: { ...base, ...answer, summary, raw: outcome.text }, costUsd });
    setEntry(check.id, { state: 'done', status: answer.status, counts: countFindings(answer.findings), summary: summary || STATUS_LABEL[answer.status], costUsd });
  };

  // A small pool: each worker takes the next check, so a slow check never holds back one that could start.
  const queue = [...plan.checks];
  const worker = async () => {
    for (let check = queue.shift(); check; check = queue.shift()) await runOne(check);
  };
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL_CHECKS, plan.checks.length) }, worker));

  const sectionsIn = plan.checks.map((check) => results.get(check.id)?.section
    ?? { id: check.id, name: check.name, icon: check.icon, status: 'stopped' as CheckStatus, summary: 'Stopped before it started.', verdict: null, findings: [], notVerified: '' });
  const at = host.now();
  const report = formatCombinedReport({ label: plan.label, provenance: plan.provenance, at, sections: sectionsIn });
  const sections: CheckSection[] = sectionsIn.map((section) => ({ ...section, counts: countFindings(section.findings), body: '' }));
  const costUsd = [...results.values()].reduce((sum, entry) => sum + entry.costUsd, 0);
  let saved: SavedReport | null = null;
  let saveError = '';
  try {
    saved = await plan.save(report, sections);
  } catch (error) {
    saveError = error instanceof Error ? error.message : String(error);
  }
  item = {
    ...item,
    state: signal.aborted ? 'stopped' : 'done',
    endedAt: at,
    ...(costUsd > 0 ? { costUsd } : {}),
    ...(saved ? { report: { ...(saved.artifactId ? { artifactId: saved.artifactId } : {}), ...(saved.path ? { path: saved.path } : {}), ...(saved.name ? { name: saved.name } : {}), ...(saved.title ? { title: saved.title } : {}) } } : {}),
    ...(!saved ? { reportText: report } : {}),
    ...(saveError ? { error: `The report could not be saved: ${saveError}` } : {}),
  };
  host.update(item);
  return { item, report, sections, text: resultText(plan, sections, report, saved, signal.aborted, saveError) };
}

/** What the session that called `run_checks` reads back: a one-line tally per check, where the report is, then the report. */
function resultText(plan: CheckRunPlan, sections: CheckSection[], report: string, saved: SavedReport | null, stopped: boolean, saveError: string): string {
  const tally = sections.map((section) => {
    const counts = section.counts ?? EMPTY;
    const found = counts.high + counts.medium + counts.low;
    return `- ${section.name}: ${STATUS_LABEL[section.status].toLowerCase()}${found ? ` (${counts.high} high, ${counts.medium} medium, ${counts.low} low)` : ''}`;
  });
  const body = report.length > MAX_RESULT_CHARS
    ? `${report.slice(0, MAX_RESULT_CHARS)}\n\n[The report is longer than this; read the rest from ${saved?.where ?? 'the saved copy'}.]`
    : report;
  return [
    `${stopped ? 'Checks run stopped' : 'Checks run finished'} on ${plan.label}: ${sections.length} check${sections.length === 1 ? '' : 's'}.`,
    ...tally,
    saved ? `The combined report is saved as ${saved.where}.` : saveError ? `The combined report could not be saved (${saveError}); it is below.` : '',
    'Nothing was changed. Summarise the findings by category for the user. Fixing is a separate step: the user can hand this report to a persona session '
      + '(the run card\'s "Hand off to fix") that judges each finding against the code and fixes only the relevant ones. Do not fix anything here unless the user asks you to.',
    '',
    body,
  ].filter((line, index) => line !== '' || index > 0).join('\n');
}
