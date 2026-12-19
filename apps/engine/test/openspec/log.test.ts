import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Question, SessionSummary } from '@howlness/protocol';
import { mergeStages, parseCustomStages } from '../../src/features/openspec/custom.js';
import {
  buildChangeLog,
  correctionError,
  correctionOf,
  matchQuestion,
  OpenSpecLog,
  type CorrectionEntry,
  type DecisionEntry,
} from '../../src/features/openspec/log.js';
import { tempDir } from '../helpers/tmp.js';

const question = (id: string, text: string, createdAt: string, answer: string | null, extra: Partial<Question> = {}): Question => ({
  id, sessionId: 's', ref: `Q-${id.padEnd(6, '0').slice(0, 6)}`, question: text, choices: [], allowFreeform: true, createdAt,
  answeredAt: answer === null ? null : createdAt.replace(':00Z', ':30Z'), answer, ...extra,
});

const session = (id: string, stage: string | null, extra: Partial<SessionSummary> = {}): SessionSummary => ({
  id, scopeId: 'scope_a', title: `Session ${id}`, kind: 'work', state: 'idle', createdAt: '2026-12-01T09:00:00Z', updatedAt: '2026-12-01T09:00:00Z',
  cwd: '.', costUsd: 0, tokens: 0, openspec: { change: 'c1', stage }, ...extra,
});

const decision = (input: Partial<DecisionEntry> & { id: string; text: string; at: string }): DecisionEntry => ({
  change: 'c1', stage: null, sessionId: null, questionId: null, question: null, reason: null, ...input,
});

const correction = (input: Partial<CorrectionEntry> & { id: string; summary: string; at: string }): CorrectionEntry => ({
  change: 'c1', stage: null, sessionId: null, cause: '', fix: 'fixed', category: 'other', noticedBy: 'user', files: [], ...input,
});

describe('correctionOf', () => {
  it('fills the defaults and flattens the text', () => {
    expect(correctionOf({ summary: '  Wrong\n   thing ', fix: 'Fixed\tit', cause: 'a\n\nb' })).toEqual({
      summary: 'Wrong thing', cause: 'a b', fix: 'Fixed it', category: 'other', noticedBy: 'user', files: [],
    });
  });

  it('reads the category and who noticed it, "copilot" meaning the agent', () => {
    expect(correctionOf({ summary: 's', fix: 'f', category: 'spec-gap', noticed_by: 'copilot' })).toMatchObject({ category: 'spec-gap', noticedBy: 'agent' });
    expect(correctionOf({ summary: 's', fix: 'f', noticedBy: 'agent' })).toMatchObject({ noticedBy: 'agent' });
    expect(correctionOf({ summary: 's', fix: 'f', category: 'typo' })).toBeNull();
    expect(correctionOf({ summary: 's', fix: 'f', noticed_by: 'robot' })).toBeNull();
  });

  it('keeps up to 10 distinct files', () => {
    const files = ['a.ts', 'a.ts', ' b.ts ', '', 3, ...Array.from({ length: 12 }, (_, index) => `f${index}.ts`)];
    const cleaned = correctionOf({ summary: 's', fix: 'f', files })!.files;
    expect(cleaned).toEqual(['a.ts', 'b.ts', '3', 'f0.ts', 'f1.ts', 'f2.ts', 'f3.ts', 'f4.ts', 'f5.ts', 'f6.ts']);
    expect(correctionOf({ summary: 's', fix: 'f', files: 'a.ts' })!.files).toEqual([]);
  });

  it('is null without a summary or a fix', () => {
    expect(correctionOf({ fix: 'f' })).toBeNull();
    expect(correctionOf({ summary: 's', fix: '   ' })).toBeNull();
    expect(correctionOf(null)).toBeNull();
    expect(correctionError()).toMatch(/^Not recorded: .*bug, missed-requirement, wrong-assumption, spec-gap, test-gap, integration, convention, other/);
  });
});

describe('matchQuestion', () => {
  const questions = [
    question('aaaaaa', 'Which token lifetime?', '2026-12-01T10:00:00Z', '15 minutes'),
    question('bbbbbb', 'Which database should we use?', '2026-12-01T11:00:00Z', 'Postgres'),
    question('cccccc', 'Lock accounts after failures?', '2026-12-01T12:00:00Z', null),
  ];

  it('finds a question by its ref, in any case', () => {
    expect(matchQuestion(questions, 'q-BBBBBB')?.id).toBe('bbbbbb');
    expect(matchQuestion(questions, 'Q-cccccc')?.id).toBe('cccccc');
    expect(matchQuestion(questions, 'Q-zzzzzz')).toBeNull();
  });

  it('finds a question by its text, exact first, else a part of it', () => {
    expect(matchQuestion(questions, '  which database should we use?  ')?.id).toBe('bbbbbb');
    expect(matchQuestion(questions, 'token lifetime')?.id).toBe('aaaaaa');
    expect(matchQuestion(questions, 'Lock accounts after failures? (asked twice)')?.id).toBe('cccccc');
    expect(matchQuestion(questions, 'Something else entirely')).toBeNull();
  });

  it('takes the newest answered question when none is named', () => {
    expect(matchQuestion(questions, '')?.id).toBe('bbbbbb');
    expect(matchQuestion(questions, null)?.id).toBe('bbbbbb');
    expect(matchQuestion([questions[2]!], undefined)).toBeNull();
  });
});

describe('OpenSpecLog', () => {
  let dir = '';
  beforeEach(() => {
    dir = tempDir('openspec-log-');
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('keeps decisions and corrections across instances, per change, and forgets a removed scope', () => {
    const log = new OpenSpecLog({ dir: () => dir });
    const first = log.recordDecision('scope_a', { change: 'c1', stage: 'Propose', sessionId: 's1', questionId: null, question: ' Use\n JWT? ', text: ' Yes ', reason: ' it is  standard ' });
    expect(first).toMatchObject({ change: 'c1', stage: 'Propose', sessionId: 's1', questionId: null, question: 'Use JWT?', text: 'Yes', reason: 'it is standard' });
    expect(first.id).toMatch(/^dec_/);
    const settled = log.recordDecision('scope_a', { change: 'c1', stage: 'Apply', sessionId: 's2', questionId: 'q1', question: 'ignored', text: 'No' });
    expect(settled).toMatchObject({ questionId: 'q1', question: null, reason: null });
    log.recordDecision('scope_a', { change: 'c2', stage: null, sessionId: null, questionId: null, text: 'Other change' });
    const fix = log.recordCorrection('scope_a', { change: 'c1', stage: 'Apply', sessionId: 's2', summary: 'S', cause: '', fix: 'F', category: 'bug', noticedBy: 'agent', files: ['a.ts'] });
    expect(fix.id).toMatch(/^cor_/);
    expect(() => log.recordDecision('scope_a', { change: 'c1', stage: null, sessionId: null, questionId: null, text: '  ' })).toThrow('The decision is empty');
    expect(() => log.entries('../evil', 'c1')).toThrow('Invalid scope id');

    const again = new OpenSpecLog({ dir: () => dir });
    const entries = again.entries('scope_a', 'c1');
    expect(entries.decisions.map((item) => item.text)).toEqual(['Yes', 'No']);
    expect(entries.corrections).toEqual([fix]);
    expect(again.entries('scope_a', 'c2').decisions.map((item) => item.text)).toEqual(['Other change']);
    expect(again.entries('scope_b', 'c1')).toEqual({ decisions: [], corrections: [] });

    again.remove('scope_a');
    expect(fs.existsSync(path.join(dir, 'scope_a.json'))).toBe(false);
    expect(again.entries('scope_a', 'c1')).toEqual({ decisions: [], corrections: [] });
  });

  it('drops malformed entries of a hand-edited file', () => {
    fs.writeFileSync(path.join(dir, 'scope_x.json'), JSON.stringify({ decisions: [{ change: 'c1', text: 'ok' }, { change: 'c1' }, null], corrections: 'x' }));
    expect(new OpenSpecLog({ dir: () => dir }).entries('scope_x', 'c1')).toEqual({ decisions: [{ change: 'c1', text: 'ok' }], corrections: [] });
  });
});

describe('buildChangeLog', () => {
  const sessions = [
    session('prop', 'Propose'),
    session('rev', 'Review'),
    session('apply', 'Apply'),
    session('sonar', 'SonarQube'),
    session('orch', null, { kind: 'workspace-master' }),
    session('broken', 'Apply'),
  ];
  const asked: Record<string, Question[]> = {
    prop: [
      question('p1', 'Which DB?', '2026-12-01T10:00:00Z', 'Postgres'),
      question('p2', 'Skip this?', '2026-12-01T10:05:00Z', null),
      question('p3', 'Settled later?', '2026-12-01T10:10:00Z', null),
    ],
    rev: [question('r1', 'Keep\n the API?', '2026-12-01T09:30:00Z', 'Yes')],
    apply: [question('a1', 'Run migrations now?', '2026-12-02T10:00:00Z', 'Later')],
    sonar: [question('s1', 'Which quality gate?', '2026-12-02T11:00:00Z', 'Sonar way')],
    orch: [question('o1', 'Split the change?', '2026-12-02T12:00:00Z', 'No')],
  };
  const questionsOf = (id: string): Question[] => {
    if (id === 'broken') throw new Error('gone');
    return asked[id] ?? [];
  };
  const decisions = [
    decision({ id: 'd1', questionId: 'r1', text: 'Yes, but version it', at: '2026-12-01T12:00:00Z' }),
    decision({ id: 'd2', questionId: 'r1', text: 'No: version the API', reason: 'clients', at: '2026-12-01T13:00:00Z' }),
    decision({ id: 'd0', questionId: 'r1', text: 'Older', at: '2026-12-01T11:00:00Z' }),
    decision({ id: 'd3', questionId: 'p3', text: 'Use feature flags', at: '2026-12-01T14:00:00Z' }),
    decision({ id: 'd4', stage: 'Apply', sessionId: 'apply', question: 'Cache size?', text: '256 MB', at: '2026-12-02T09:00:00Z' }),
    decision({ id: 'd5', stage: 'Sync', text: 'Keep both specs', at: '2026-12-03T09:00:00Z' }),
  ];
  const corrections = [
    correction({ id: 'k2', summary: 'Wrong port', fix: 'Use 8080', category: 'integration', noticedBy: 'agent', at: '2026-12-02T15:00:00Z' }),
    correction({ id: 'k1', summary: 'Missed\n null check', cause: 'No guard', fix: 'Added a guard', category: 'bug', stage: 'Apply', files: ['src/a.ts', 'src/b.ts'], at: '2026-12-02T14:00:00Z' }),
  ];
  const stages = mergeStages([], parseCustomStages([{ name: 'SonarQube', task: 'Scan', check: true }]));
  const build = (extra: Partial<Parameters<typeof buildChangeLog>[0]> = {}) =>
    buildChangeLog({ change: 'c1', sessions, questionsOf, decisions, corrections, stages, currentStep: 1, ...extra });
  const ids = (log: ReturnType<typeof buildChangeLog>, step: number) => log.steps[step]!.questions.map((item) => item.id);

  it('groups answered questions by the step of their session\'s stage, oldest first', () => {
    const log = build();
    expect(log.steps.map((step) => step.step)).toEqual(['Propose', 'Apply', 'Archive']);
    expect(ids(log, 0)).toEqual(['r1', 'p1', 'p3']);
    expect(ids(log, 1)).toEqual(['d4', 'a1', 's1', 'o1']);
    expect(ids(log, 2)).toEqual(['d5']);
    expect(log.steps[1]!.questions.find((item) => item.id === 'a1')).toMatchObject({
      sessionId: 'apply', sessionTitle: 'Session apply', stage: 'Apply', ref: 'Q-a10000', answer: 'Later', decision: null,
    });
  });

  it('puts questions of no stage on the current step, and drops a custom stage\'s without the folder\'s stages', () => {
    expect(ids(build({ currentStep: 0 }), 0)).toContain('o1');
    expect(ids(build({ currentStep: -1 }), 0)).toContain('o1');
    const plain = build({ stages: undefined });
    expect(plain.steps.flatMap((step) => step.questions.map((item) => item.id))).not.toContain('s1');
  });

  it('keeps an unanswered question only when a decision settles it, and the newest decision wins', () => {
    const log = build();
    const all = log.steps.flatMap((step) => step.questions);
    expect(all.map((item) => item.id)).not.toContain('p2');
    expect(all.find((item) => item.id === 'p3')).toMatchObject({ answer: null, answeredAt: null, decision: { text: 'Use feature flags' } });
    expect(all.find((item) => item.id === 'r1')!.decision).toEqual({ text: 'No: version the API', reason: 'clients', at: '2026-12-01T13:00:00Z' });
    expect(all.find((item) => item.id === 'd4')).toMatchObject({ question: 'Cache size?', sessionTitle: 'Session apply', ref: null, answer: null, decision: { text: '256 MB' } });
    expect(all.find((item) => item.id === 'd5')).toMatchObject({ question: 'Decision', sessionId: '', sessionTitle: '' });
  });

  it('writes each step\'s questions as Markdown, a decision replacing the answer', () => {
    const log = build();
    expect(log.steps[0]!.markdown).toBe('### c1 · Propose: questions and answers\n\n'
      + '1. **Keep the API?**\n   → No: version the API\n'
      + '2. **Which DB?**\n   → Postgres\n'
      + '3. **Settled later?**\n   → Use feature flags\n');
    expect(build({ sessions: [], decisions: [] }).steps[0]!.markdown).toBe('');
  });

  it('lists the corrections oldest first with their label, and as Markdown', () => {
    const log = build();
    expect(log.corrections.map((item) => [item.id, item.categoryLabel])).toEqual([['k1', 'Bug'], ['k2', 'Integration']]);
    expect(log.correctionsMarkdown).toBe('### c1 · Retro: corrections after the first implementation\n\n'
      + '1. **Missed null check** (Bug, found in Apply, noticed by the user)\n'
      + '   - Cause: No guard\n'
      + '   - Fix: Added a guard\n'
      + '   - Files: src/a.ts, src/b.ts\n'
      + '2. **Wrong port** (Integration, noticed by the agent)\n'
      + '   - Fix: Use 8080\n');
    expect(build({ corrections: [] }).correctionsMarkdown).toBeNull();
  });
});
