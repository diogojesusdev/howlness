import fs from 'node:fs';
import path from 'node:path';
import type { ChangeLog, CorrectionCategory, LoggedCorrection, LoggedQuestion, OpenSpecStep, Question, SessionSummary } from '@howlness/protocol';
import { paths } from '../../paths.js';
import { readJson, writeJson } from '../../store.js';
import { STEP_NAMES, stepOfAction, type StageDef } from './stages.js';

/**
 * The questions and decisions log of a change, and its corrections (retro)
 * (Phase 4.5). Ported from the legacy tool's `questionsByStep`,
 * `questionsMarkdown`, `correctionsMarkdown` and the `record_decision` /
 * `record_correction` tools of its ask server.
 *
 * Questions are not stored here: they are the `ask_user` questions the core
 * already keeps per session, read from the change's tagged sessions. What the
 * agents record on top (a settled decision for a question, a correction made
 * after the first implementation) is kept per folder in
 * `<dataDir>/openspec/log/<scopeId>.json`, never in the store.
 */

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });
const SCOPE_ID = /^[A-Za-z0-9_-]+$/;
const MAX_ENTRIES = 2000;

export const CORRECTION_CATEGORIES: CorrectionCategory[] = ['bug', 'missed-requirement', 'wrong-assumption', 'spec-gap', 'test-gap', 'integration', 'convention', 'other'];
export const CORRECTION_NOTICED_BY = ['user', 'agent'] as const;
export const CORRECTION_CATEGORY_LABELS: Record<CorrectionCategory, string> = {
  bug: 'Bug', 'missed-requirement': 'Missed requirement', 'wrong-assumption': 'Wrong assumption', 'spec-gap': 'Spec gap',
  'test-gap': 'Test gap', integration: 'Integration', convention: 'Convention', other: 'Other',
};
const CORRECTION_LIMITS = { summary: 300, cause: 600, fix: 600, file: 200, files: 10 };
const DECISION_LIMITS = { text: 1000, reason: 400, question: 500 };
/** The ref the core gives a question (`Q-` and six characters). */
export const QUESTION_REF = /^Q-[0-9a-z]{6}$/i;

export const DECISION_TOOL_RESULT = 'The decision was recorded in the change\'s log. Continue with your task.';
export const CORRECTION_TOOL_RESULT = 'The correction was recorded in the change\'s retro. Continue with your task.';

export interface DecisionEntry {
  id: string;
  change: string;
  stage: string | null;
  sessionId: string | null;
  /** The question it settles (by id), or null for a decision of its own. */
  questionId: string | null;
  /** The question's text, for a decision of its own. */
  question: string | null;
  text: string;
  reason: string | null;
  at: string;
}

export interface CorrectionEntry {
  id: string;
  change: string;
  stage: string | null;
  sessionId: string | null;
  summary: string;
  cause: string;
  fix: string;
  category: CorrectionCategory;
  noticedBy: 'user' | 'agent';
  files: string[];
  at: string;
}

interface LogFile {
  decisions: DecisionEntry[];
  corrections: CorrectionEntry[];
}

const flatText = (value: unknown, max: number) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The correction of a `record_correction` call, cleaned, or null when the call is not valid. */
export function correctionOf(args: Record<string, unknown> | null | undefined): Omit<CorrectionEntry, 'id' | 'change' | 'stage' | 'sessionId' | 'at'> | null {
  const summary = flatText(args?.summary, CORRECTION_LIMITS.summary);
  const fix = flatText(args?.fix, CORRECTION_LIMITS.fix);
  if (!summary || !fix) return null;
  const category = args?.category === undefined || args?.category === null || args?.category === '' ? 'other' : String(args.category);
  const rawBy = args?.noticed_by ?? args?.noticedBy;
  // The legacy tool said "copilot" for the agent.
  const noticedBy = rawBy === undefined || rawBy === null || rawBy === '' ? 'user' : String(rawBy) === 'copilot' ? 'agent' : String(rawBy);
  if (!CORRECTION_CATEGORIES.includes(category as CorrectionCategory) || !(CORRECTION_NOTICED_BY as readonly string[]).includes(noticedBy)) return null;
  const files = [...new Set((Array.isArray(args?.files) ? args.files : []).map((file) => flatText(file, CORRECTION_LIMITS.file)).filter(Boolean))].slice(0, CORRECTION_LIMITS.files);
  return { summary, cause: flatText(args?.cause, CORRECTION_LIMITS.cause), fix, category: category as CorrectionCategory, noticedBy: noticedBy as 'user' | 'agent', files };
}

export const correctionError = (): string => 'Not recorded: give a `summary` of what was wrong and the `fix` that corrected it; `category` must be one of: '
  + `${CORRECTION_CATEGORIES.join(', ')}; \`noticed_by\` must be user or agent. Call record_correction again.`;

/**
 * Which question a `record_decision` call settles: a ref (`Q-1a2b3c`), the
 * question's text, or (neither given) the session's newest answered question.
 * Null when nothing matches: the decision then stands on its own.
 */
export function matchQuestion(questions: Question[], wanted: string | null | undefined): Question | null {
  const text = (wanted ?? '').trim();
  const answered = questions.filter((question) => question.answeredAt);
  if (!text) return answered.at(-1) ?? null;
  if (QUESTION_REF.test(text)) return questions.find((question) => question.ref.toLowerCase() === text.toLowerCase()) ?? null;
  const lower = text.toLowerCase();
  return questions.find((question) => question.question.trim().toLowerCase() === lower)
    ?? questions.find((question) => question.question.toLowerCase().includes(lower) || lower.includes(question.question.trim().toLowerCase()))
    ?? null;
}

let counter = 0;
const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${(counter++).toString(36)}`;

export class OpenSpecLog {
  #dir: () => string;
  #cache = new Map<string, LogFile>();

  constructor(options: { dir?: () => string } = {}) {
    this.#dir = options.dir ?? (() => path.join(paths.root(), 'openspec', 'log'));
  }

  #file(scopeId: string): string {
    if (!SCOPE_ID.test(scopeId)) throw fail('Invalid scope id');
    return path.join(this.#dir(), `${scopeId}.json`);
  }

  #read(scopeId: string): LogFile {
    const cached = this.#cache.get(scopeId);
    if (cached) return cached;
    const raw = readJson<Partial<LogFile> | null>(this.#file(scopeId), null);
    const value: LogFile = {
      decisions: Array.isArray(raw?.decisions) ? raw.decisions.filter((item) => item && typeof item.text === 'string' && typeof item.change === 'string') : [],
      corrections: Array.isArray(raw?.corrections) ? raw.corrections.filter((item) => item && typeof item.summary === 'string' && typeof item.change === 'string') : [],
    };
    this.#cache.set(scopeId, value);
    return value;
  }

  #write(scopeId: string, value: LogFile): void {
    const trimmed = { decisions: value.decisions.slice(-MAX_ENTRIES), corrections: value.corrections.slice(-MAX_ENTRIES) };
    this.#cache.set(scopeId, trimmed);
    writeJson(this.#file(scopeId), trimmed);
  }

  recordDecision(scopeId: string, input: Omit<DecisionEntry, 'id' | 'at' | 'text' | 'reason' | 'question'> & { text: string; reason?: string | null; question?: string | null }): DecisionEntry {
    const text = String(input.text ?? '').trim().slice(0, DECISION_LIMITS.text);
    if (!text) throw fail('The decision is empty');
    const entry: DecisionEntry = {
      id: newId('dec'),
      change: input.change,
      stage: input.stage,
      sessionId: input.sessionId,
      questionId: input.questionId,
      question: input.questionId ? null : (input.question ? flatText(input.question, DECISION_LIMITS.question) || null : null),
      text,
      reason: input.reason ? flatText(input.reason, DECISION_LIMITS.reason) || null : null,
      at: new Date().toISOString(),
    };
    const current = this.#read(scopeId);
    this.#write(scopeId, { ...current, decisions: [...current.decisions, entry] });
    return entry;
  }

  recordCorrection(scopeId: string, input: Omit<CorrectionEntry, 'id' | 'at'>): CorrectionEntry {
    const entry: CorrectionEntry = { ...input, id: newId('cor'), at: new Date().toISOString() };
    const current = this.#read(scopeId);
    this.#write(scopeId, { ...current, corrections: [...current.corrections, entry] });
    return entry;
  }

  entries(scopeId: string, change: string): LogFile {
    const all = this.#read(scopeId);
    return { decisions: all.decisions.filter((item) => item.change === change), corrections: all.corrections.filter((item) => item.change === change) };
  }

  remove(scopeId: string): void {
    this.#cache.delete(scopeId);
    try {
      fs.rmSync(this.#file(scopeId), { force: true });
    } catch {
      // nothing saved
    }
  }
}

// ---------- the log of a change ----------

/** Logged questions by step index; a question of no stage (a Workspace Master's) goes to `current`. Oldest first. */
export function questionsByStep(questions: LoggedQuestion[], stages?: StageDef[], current = 0): Map<number, LoggedQuestion[]> {
  const result = new Map<number, LoggedQuestion[]>();
  for (const question of [...questions].sort((a, b) => a.askedAt.localeCompare(b.askedAt))) {
    const own = stepOfAction(question.stage, stages);
    const step = own >= 0 ? own : question.stage ? -1 : current;
    if (step < 0) continue;
    if (!result.has(step)) result.set(step, []);
    result.get(step)!.push(question);
  }
  return result;
}

const flat = (text: string) => text.replace(/\s*\n\s*/g, ' ');

/**
 * What was decided in a step, as Markdown to paste in a PR, an issue or the
 * design. A decision recorded after the answer replaces the answer.
 */
export function questionsMarkdown(change: string, stepName: string, questions: LoggedQuestion[]): string {
  const answerOf = (question: LoggedQuestion) => (question.decision ? flat(question.decision.text) : flat(question.answer ?? '_not answered_'));
  const lines = questions.map((question, index) => `${index + 1}. **${flat(question.question)}**\n   → ${answerOf(question)}`);
  return `### ${change} · ${stepName}: questions and answers\n\n${lines.join('\n')}\n`;
}

/** The corrections made after the first implementation, as Markdown to paste in a retro, a PR or an issue. */
export function correctionsMarkdown(change: string, corrections: Array<Pick<LoggedCorrection, 'summary' | 'cause' | 'fix' | 'category' | 'stage' | 'noticedBy' | 'files'>>): string {
  const lines = corrections.map((item, index) => [
    `${index + 1}. **${flat(item.summary)}** (${CORRECTION_CATEGORY_LABELS[item.category] ?? item.category}${item.stage ? `, found in ${item.stage}` : ''}, noticed by ${item.noticedBy === 'agent' ? 'the agent' : 'the user'})`,
    item.cause ? `   - Cause: ${flat(item.cause)}` : null,
    `   - Fix: ${flat(item.fix)}`,
    item.files.length ? `   - Files: ${item.files.join(', ')}` : null,
  ].filter(Boolean).join('\n'));
  return `### ${change} · Retro: corrections after the first implementation\n\n${lines.join('\n')}\n`;
}

/**
 * The log of one change: every answered question of its sessions (with the
 * newest decision that settles it), decisions of their own, and corrections,
 * grouped by step with Markdown to copy.
 */
export function buildChangeLog(input: {
  change: string;
  sessions: SessionSummary[];
  questionsOf: (sessionId: string) => Question[];
  decisions: DecisionEntry[];
  corrections: CorrectionEntry[];
  stages?: StageDef[];
  /** The change's bar step, for questions of no stage. */
  currentStep?: number;
}): ChangeLog {
  const settled = new Map<string, DecisionEntry>();
  for (const decision of input.decisions) {
    if (!decision.questionId) continue;
    const prev = settled.get(decision.questionId);
    if (!prev || decision.at >= prev.at) settled.set(decision.questionId, decision);
  }
  const logged: LoggedQuestion[] = [];
  const bySession = new Map(input.sessions.map((session) => [session.id, session]));
  for (const session of input.sessions) {
    let questions: Question[] = [];
    try {
      questions = input.questionsOf(session.id);
    } catch {
      continue;
    }
    for (const question of questions) {
      const decision = settled.get(question.id);
      if (!question.answeredAt && !decision) continue;
      logged.push({
        id: question.id,
        sessionId: session.id,
        sessionTitle: session.title,
        stage: session.openspec?.stage ?? null,
        ref: question.ref,
        question: question.question,
        answer: question.answer ?? null,
        askedAt: question.createdAt,
        answeredAt: question.answeredAt ?? null,
        decision: decision ? { text: decision.text, reason: decision.reason, at: decision.at } : null,
      });
    }
  }
  for (const decision of input.decisions) {
    if (decision.questionId && logged.some((item) => item.id === decision.questionId)) continue;
    const session = decision.sessionId ? bySession.get(decision.sessionId) : undefined;
    logged.push({
      id: decision.id,
      sessionId: decision.sessionId ?? '',
      sessionTitle: session?.title ?? '',
      stage: decision.stage,
      ref: null,
      question: decision.question ?? 'Decision',
      answer: null,
      askedAt: decision.at,
      answeredAt: null,
      decision: { text: decision.text, reason: decision.reason, at: decision.at },
    });
  }
  const grouped = questionsByStep(logged, input.stages, Math.max(0, input.currentStep ?? 0));
  const steps = STEP_NAMES.map((step: OpenSpecStep, index) => {
    const questions = grouped.get(index) ?? [];
    return { step, questions, markdown: questions.length ? questionsMarkdown(input.change, step, questions) : '' };
  });
  const corrections: LoggedCorrection[] = [...input.corrections]
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((item) => ({
      id: item.id,
      sessionId: item.sessionId,
      stage: item.stage,
      at: item.at,
      summary: item.summary,
      cause: item.cause,
      fix: item.fix,
      category: item.category,
      categoryLabel: CORRECTION_CATEGORY_LABELS[item.category] ?? item.category,
      noticedBy: item.noticedBy,
      files: item.files,
    }));
  return { change: input.change, steps, corrections, correctionsMarkdown: corrections.length ? correctionsMarkdown(input.change, corrections) : null };
}
