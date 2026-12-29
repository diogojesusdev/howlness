import { STATUS_LABEL, type ChangeDetail, type ChangeLog, type ChangeSummary, type CheckState, type CodeChange, type Invalidation, type NextStepCandidate, type ReviewVerdict, type SessionSummary } from '@howlness/protocol';
import { attentionFacts } from './invalidations.js';
import { stateKind } from './stages.js';

/**
 * The text `openspec_status` returns: where a change stands, for an agent that
 * coordinates it (the legacy tool's Workspace Master state digest, adapted: the
 * engine computes it on each call instead of writing state.md before a turn).
 * Pure: the bridge in tools.ts gathers the facts.
 */

export const DIGEST_MAX = 6500;
/** How much of the local environment's text the digest carries (the legacy tool's LOCAL_ENV_DIGEST_MAX). */
const ENV_MAX = 1200;
/** The code repos' status in the digest: PR, CI, comments and local work per repo. */
const REPORT_MAX = 2200;
const SESSIONS_SHOWN = [25, 15, 8];

export const oneLine = (value: unknown, max: number): string => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

const clock = (iso: string | null | undefined): string => (iso ? String(iso).slice(0, 16).replace('T', ' ') : '');

export function reviewLine(review: ReviewVerdict | null, gate: string | null): string {
  if (!review) return `review.md: none yet${gate ? ` (Apply waits: ${gate})` : ''}`;
  const applied = review.changesApplied ? `, changes applied: ${review.changesApplied}` : '';
  return `review.md: ${review.verdict ?? 'no verdict'}${applied} (${review.passed ? 'passes: Apply is allowed' : `does not pass yet: ${gate ?? 'Apply is not allowed'}`})`;
}

export function checkLine(check: CheckState): string {
  const run = check.run;
  const state = run.kind === 'never'
    ? 'never run'
    : run.kind === 'fresh'
      ? `up to date (ran ${clock(run.at)})`
      : `OUT OF DATE (the code changed ${clock(run.changedAt)}, after the run at ${clock(run.at)})`;
  const now = check.running ? `, ${check.running.state === 'needs' ? 'running and waiting for the user' : 'running now'}` : '';
  const result = check.result;
  const found = result
    ? `; last result: ${STATUS_LABEL[result.status]}${result.status === 'findings' ? ` (${result.counts.high} high, ${result.counts.medium} medium, ${result.counts.low} low)` : ''}${result.report ? `, report ${result.report}` : ''}`
    : '';
  return `${check.name}: ${state}${now}${found}`;
}

export function sessionState(session: SessionSummary): string {
  const kind = stateKind(session);
  if (session.archivedAt) return 'archived';
  if (kind === 'needs') return 'waits for the user';
  return kind;
}

export function sessionLine(session: SessionSummary, self: string | null): string {
  const role = session.kind === 'workspace-master' && !session.openspec ? 'Workspace Master'
    : session.kind === 'workspace-master' && !session.openspec?.stage ? 'Change Master'
    : session.openspec?.stage ?? 'no stage';
  const bits = [
    role,
    `"${oneLine(session.title, 60)}"`,
    sessionState(session),
    `updated ${clock(session.updatedAt)}`,
    session.id === self ? 'this is you' : session.launchedBy && session.launchedBy === self ? 'started by you' : null,
  ].filter(Boolean);
  return `- \`${session.id}\` · ${bits.join(' · ')}`;
}

const LOG_SHOWN = 6;
const FACTS_SHOWN = 6;
const STEPS_SHOWN = 4;
const FACT_LABEL: Record<Invalidation['artifact'], string> = { specs: 'specs + tasks', review: 'review.md', verify: 'verify.md', 'code-check': 'check', push: 'not pushed', ci: 'CI', deploy: 'deploy' };

/** "What may be out of date": the stale and undecidable facts (invalidations.ts), or one line saying nothing is. */
export function invalidationLines(facts: Invalidation[] | null | undefined, reposRead = true): string[] {
  if (!facts) return [];
  const shown = attentionFacts(facts);
  const compared = `specs, review, verify, code checks${reposRead ? ', push and CI' : ' and uncommitted work (pull requests and CI were not read)'}`;
  if (!shown.length) return [`What may be out of date: nothing found (${compared} compared).`];
  const lines = shown.slice(0, FACTS_SHOWN).map((fact) => {
    const what = `${FACT_LABEL[fact.artifact]}${fact.name ? ` ${fact.name}` : ''}${fact.repo && fact.artifact !== 'push' && fact.artifact !== 'ci' && fact.artifact !== 'deploy' ? ` (${fact.repo})` : ''}`;
    return `- ${fact.state === 'stale' ? '✗' : '?'} ${what}: ${oneLine(fact.cause, 220)}`;
  });
  return [`What may be out of date (from file, commit and run times; ${compared} compared):\n${lines.join('\n')}${shown.length > FACTS_SHOWN ? `\n- … ${shown.length - FACTS_SHOWN} more` : ''}`];
}

/** "Suggested next": the rule table's steps (next-candidates.ts), best first; the app pins the top ones under replies. */
export function candidateLines(candidates: NextStepCandidate[] | null | undefined): string[] {
  if (!candidates) return [];
  if (!candidates.length) return ['Suggested next: nothing the state calls for right now.'];
  const lines = candidates.slice(0, STEPS_SHOWN).map((item) => `- ${item.label} (\`${item.action.kind}\`${'stage' in item.action && item.action.kind === 'openspec_stage' ? ` ${item.action.stage}` : ''}): ${oneLine(item.reason, 200)}`);
  return [`Suggested next (ranked by the app from this state, best first; offer them with suggest_next_steps when they fit):\n${lines.join('\n')}`];
}

/** What was decided and corrected so far (Phase 4.5), newest decisions first. */
export function logLines(log: ChangeLog | null | undefined): string[] {
  if (!log) return [];
  const lines: string[] = [];
  const questions = log.steps.flatMap((step) => step.questions).sort((a, b) => (b.decision?.at ?? b.answeredAt ?? b.askedAt).localeCompare(a.decision?.at ?? a.answeredAt ?? a.askedAt));
  if (questions.length) {
    const shown = questions.slice(0, LOG_SHOWN).map((item) => `- "${oneLine(item.question, 90)}" → ${oneLine(item.decision?.text ?? item.answer ?? '', 120)}${item.stage ? ` (${item.stage})` : ''}`);
    lines.push(`Questions and decisions (${questions.length}, newest first):\n${shown.join('\n')}${questions.length > LOG_SHOWN ? '\n- …' : ''}`);
  }
  if (log.corrections.length) {
    const kinds = [...new Set(log.corrections.map((item) => item.categoryLabel))].join(', ');
    lines.push(`Corrections after the first implementation: ${log.corrections.length} (${kinds}).`);
  }
  return lines;
}

/** The full state of one change. */
export function changeDigest(input: {
  detail: ChangeDetail;
  checks: CheckState[];
  code: CodeChange[];
  /** Its questions, decisions and corrections. */
  log?: ChangeLog | null;
  /** The change's local environment as text (localEnvText), when it has one. */
  env?: string | null;
  /** Where its code repos stand (reportText), when it was read. */
  report?: string | null;
  /** The other pull requests the change depends on (relatedPrsText). */
  related?: string | null;
  /** What may be out of date (invalidations.ts). */
  invalidations?: Invalidation[] | null;
  /** Whether the repos' pull requests and CI were part of `invalidations`. */
  reposRead?: boolean;
  /** The ranked next steps (next-candidates.ts). */
  candidates?: NextStepCandidate[] | null;
  /** What waits for the user in any session of the change, its sub-agents included. */
  asks?: string[];
  /** The session asking (marked "this is you" / "started by you"). */
  self?: string | null;
  now?: Date;
}): string {
  const { detail, checks, code } = input;
  const self = input.self ?? null;
  const now = (input.now ?? new Date()).toISOString();
  const header = [
    `## OpenSpec change \`${detail.name}\`${detail.title && detail.title !== detail.name ? ` · ${oneLine(detail.title, 100)}` : ''}`,
    `Read ${clock(now)} UTC. Sessions keep working, so this can be older by the time you answer.`,
    `Folder: ${detail.path}/`,
  ];
  const tasks = detail.taskList ? ` · tasks ${detail.taskList.done}/${detail.taskList.total}` : detail.tasks ? ` · tasks ${detail.tasks.done}/${detail.tasks.total}` : '';
  const facts: string[] = [`Step: ${detail.archived ? `archived ${detail.archivedOn ?? ''}`.trim() : `${detail.step} (${detail.label})`}${tasks}`];
  if (detail.artifacts.some((artifact) => artifact.id === 'review')) facts.push(reviewLine(detail.review, detail.reviewGate));
  if (detail.reviewOverride) facts.push('The user chose "Apply anyway": the review gate is open for this change.');
  const written = detail.artifacts.map((artifact) => `${artifact.id}${artifact.present ? ' ✓' : ' –'}`).join(', ');
  if (written) facts.push(`Artifacts: ${written}`);
  if (detail.next) facts.push(`Next: ${detail.next.name} (${detail.next.text})${detail.next.enabled ? ', can start now' : `, waits: ${detail.next.waitText ?? 'not available yet'}`}`);

  const startable = detail.actions.filter((action) => action.enabled).map((action) => action.name);
  const running = detail.actions.filter((action) => action.running).map((action) => `${action.name}${action.running!.state === 'needs' ? ' (waits for the user)' : ''}`);
  const waiting = detail.actions.filter((action) => !action.enabled && !action.running).map((action) => `${action.name} (${action.waitText ?? 'not available yet'})`);
  if (!detail.archived) {
    facts.push(`Stages running: ${running.join(', ') || 'none'}`);
    facts.push(`Stages that can start: ${startable.join(', ') || 'none'}`);
    if (waiting.length) facts.push(`Stages that wait: ${waiting.join('; ')}`);
  }
  if (checks.length) {
    facts.push(`Code checks:\n${checks.map((check) => `- ${checkLine(check)}`).join('\n')}`);
    const notes = code.filter((place) => place.error).map((place) => `${place.name}: ${place.error}`);
    if (notes.length) facts.push(`(${notes.join('; ')})`);
  }
  const open = detail.taskList?.items.filter((item) => !item.done) ?? [];
  if (open.length) facts.push(`Open tasks (${open.length}): ${open.slice(0, 6).map((item) => oneLine(item.text, 90)).join(' · ')}${open.length > 6 ? ' · …' : ''}`);
  facts.push(...invalidationLines(input.invalidations, input.reposRead ?? true));
  if (input.asks) facts.push(`Waiting for the user: ${input.asks.length ? input.asks.slice(0, 6).map((ask) => oneLine(ask, 220)).join('; ') : 'nothing'}`);
  facts.push(...candidateLines(input.candidates));
  facts.push(...logLines(input.log));
  if (input.report) facts.push(input.report.length > REPORT_MAX ? `${input.report.slice(0, REPORT_MAX - 1)}…` : input.report);
  if (input.related) facts.push(input.related.length > REPORT_MAX ? `${input.related.slice(0, REPORT_MAX - 1)}…` : input.related);
  if (input.env) facts.push(input.env.length > ENV_MAX ? `${input.env.slice(0, ENV_MAX - 1)}…` : input.env);

  const sessions = detail.sessions;
  const asking = sessions.filter((session) => !session.archivedAt && stateKind(session) === 'needs').length;
  const listing = (count: number) => `Sessions (${sessions.length})${asking ? `, ${asking} waiting for the user` : ''}:\n`
    + (sessions.slice(0, count).map((session) => sessionLine(session, self)).join('\n') || '- none yet')
    + (sessions.length > count ? `\n- … ${sessions.length - count} more` : '');
  const build = (count: number) => [...header, ...facts, listing(count)].join('\n');
  return SESSIONS_SHOWN.map(build).find((text) => text.length <= DIGEST_MAX) ?? build(SESSIONS_SHOWN.at(-1)!).slice(0, DIGEST_MAX);
}

/** What only the overview of the whole store adds to a change's line, already read by the caller. */
export interface StoreChangeFacts {
  /** The change's next step in words, when it could be read in time. */
  next?: string | null;
  /** What waits for the user in any session of the change, its sub-agents included. */
  asks?: string[];
  /** The Change Master's last words about the change, and when. */
  master?: { text: string; at: string | null } | null;
}

/** A few lines per active change, for an overview of the whole store: what the fixed status answer needs. */
export function storeDigest(input: {
  label: string;
  schema: string | null;
  changes: ChangeSummary[];
  sessionsOf: (change: string) => SessionSummary[];
  factsOf?: (change: string) => StoreChangeFacts | null;
}): string {
  const lines = [`OpenSpec ${input.label} (schema ${input.schema ?? 'spec-driven'}): ${input.changes.length} active change${input.changes.length === 1 ? '' : 's'}.`];
  for (const change of input.changes) {
    const sessions = input.sessionsOf(change.name).filter((session) => !session.archivedAt);
    const busy = sessions
      .filter((session) => ['running', 'needs'].includes(stateKind(session)) && session.openspec?.stage)
      .map((session) => `${session.openspec!.stage}${stateKind(session) === 'needs' ? ' (waits for the user)' : ''}`);
    const bits = [
      `\`${change.id}\``,
      `${change.step} (${change.label})`,
      change.tasks ? `tasks ${change.tasks.done}/${change.tasks.total}` : null,
      change.review ? `review ${change.review.verdict ?? 'without verdict'}${change.review.passed ? ' (passes)' : ''}` : null,
      busy.length ? `running: ${busy.join(', ')}` : null,
      `${sessions.length} session${sessions.length === 1 ? '' : 's'}`,
    ].filter(Boolean);
    lines.push(`- ${bits.join(' · ')}`);
    const facts = input.factsOf?.(change.name);
    if (!facts) continue;
    lines.push(`  Title: ${oneLine(change.title, 100)}`);
    lines.push(`  Waiting for the user: ${facts.asks?.length ? facts.asks.slice(0, 4).map((ask) => oneLine(ask, 220)).join('; ') : 'nothing'}`);
    if (facts.next) lines.push(`  Next: ${oneLine(facts.next, 160)}`);
    if (facts.master?.text) lines.push(`  Its Change Master said${facts.master.at ? ` (${clock(facts.master.at)})` : ''}: "${oneLine(facts.master.text, 240)}"`);
  }
  if (!input.changes.length) lines.push('- none');
  lines.push('Call openspec_status with a change id for its sessions, checks and next action.');
  return lines.join('\n');
}
