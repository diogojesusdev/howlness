import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Question, Scope, SessionSummary } from '@howlness/protocol';
import { mergeStages, parseCustomStages } from '../../src/features/openspec/custom.js';
import { changeDigest, logLines } from '../../src/features/openspec/digest.js';
import { buildChangeLog, CORRECTION_TOOL_RESULT, DECISION_TOOL_RESULT, OpenSpecLog } from '../../src/features/openspec/log.js';
import { StageRunner, type RunnerDeps } from '../../src/features/openspec/runner.js';
import { readSchema } from '../../src/features/openspec/schema.js';
import { OpenSpecState } from '../../src/features/openspec/state.js';
import { SUMMARY_STAGE } from '../../src/features/openspec/summary.js';
import { openspecBridge, TurnTracker } from '../../src/features/openspec/tools.js';
import { tempDir } from '../helpers/tmp.js';
import { copyFixture } from './fixtures.js';

type CreateInput = Parameters<RunnerDeps['sessions']['create']>[0];

let root = '';
let data = '';
let scope: Scope;
let sessions: SessionSummary[];
let created: CreateInput[];
let state: OpenSpecState;
let runner: StageRunner;
let log: OpenSpecLog;
let notified: string[];

const question = (id: string, ref: string, text: string, createdAt: string, answer: string | null): Question => ({
  id, sessionId: 'prop', ref, question: text, choices: [], allowFreeform: true, createdAt, answeredAt: answer === null ? null : createdAt, answer,
});

const QUESTIONS = [
  question('q1', 'Q-abc123', 'Which token lifetime?', '2026-12-08T09:00:00Z', '15 minutes'),
  question('q2', 'Q-def456', 'Lock accounts after failures?', '2026-12-08T09:10:00Z', 'After 5'),
  question('q3', 'Q-ghi789', 'Notify by email?', '2026-12-08T09:20:00Z', null),
];

const summary = (input: Partial<SessionSummary> & { id: string }): SessionSummary => ({
  scopeId: scope.id, title: input.id, kind: 'work', state: 'idle', createdAt: '2026-12-08T09:00:00Z', updatedAt: '2026-12-08T10:00:00Z',
  cwd: root, costUsd: 0, tokens: 0, ...input,
});

beforeEach(() => {
  root = copyFixture('tdd-store');
  data = tempDir('openspec-log-tools-');
  scope = {
    id: 'scope_log', kind: 'folder', label: 'store', path: root, addedAt: '2026-12-01T00:00:00Z',
    openspec: { root, storeId: 'fixture-store', schema: 'tdd-workflow', activeChanges: 2, cli: null },
  };
  sessions = [];
  created = [];
  notified = [];
  state = new OpenSpecState({ dir: () => path.join(data, 'state') });
  log = new OpenSpecLog({ dir: () => path.join(data, 'log') });
  const fake = {
    summaries: (scopeId?: string) => sessions.filter((session) => !scopeId || session.scopeId === scopeId),
    create: async (input: CreateInput) => {
      created.push(input);
      const made = summary({
        id: `s${created.length}`, title: input.title, state: 'running',
        openspec: input.openspec ? { change: input.openspec.change, stage: input.openspec.stage ?? null, ...(input.openspec.checks ? { checks: input.openspec.checks } : {}) } : null,
      });
      sessions.push(made);
      return { record: {} as never, summary: made };
    },
  };
  runner = new StageRunner({
    sessions: fake as unknown as RunnerDeps['sessions'],
    state,
    settings: { get: () => ({ defaultPresetId: null }) } as unknown as RunnerDeps['settings'],
    skills: () => [],
    branch: async () => 'main',
    codeChanges: async () => [],
    envFolder: (scopeId, change) => path.join(data, 'env', scopeId, change),
    reviewFolder: (scopeId, change) => path.join(data, 'reviews', scopeId, change),
  });
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(data, { recursive: true, force: true });
});

const bridge = (change: string | null = 'harden-auth', questions: Question[] = QUESTIONS) => openspecBridge({
  runner, turns: new TurnTracker(), scope: () => scope, sessionId: 'prop', change,
  log: { log, questions: () => questions, stage: 'Propose', notify: (name) => notified.push(name) },
});
const decisions = () => log.entries(scope.id, 'harden-auth').decisions;

describe('record_decision', () => {
  it('settles the question named by its ref, for the tagged change', async () => {
    expect(await bridge().recordDecision!({ question: 'q-ABC123', decision: ' 15 minutes, refresh at 10 ', reason: 'security review' })).toBe(DECISION_TOOL_RESULT);
    expect(decisions()).toEqual([expect.objectContaining({
      change: 'harden-auth', stage: 'Propose', sessionId: 'prop', questionId: 'q1', question: null, text: '15 minutes, refresh at 10', reason: 'security review',
    })]);
    expect(notified).toEqual(['harden-auth']);
  });

  it('settles the newest answered question when none is named', async () => {
    await bridge().recordDecision!({ decision: 'Lock after 5, for 15 minutes' });
    expect(decisions()[0]).toMatchObject({ questionId: 'q2', question: null, reason: null });
  });

  it('stands on its own when the question matches none, or nothing was asked', async () => {
    await bridge().recordDecision!({ question: 'Should we log out everywhere?', decision: 'Yes' });
    await bridge('harden-auth', []).recordDecision!({ decision: 'Keep the old endpoint' });
    expect(decisions().map((item) => [item.questionId, item.question, item.text])).toEqual([
      [null, 'Should we log out everywhere?', 'Yes'],
      [null, null, 'Keep the old endpoint'],
    ]);
  });

  it('refuses an empty decision, an unknown change and a missing change', async () => {
    expect(await bridge().recordDecision!({ decision: '   ' })).toBe('Not recorded: the decision is empty. Call record_decision again with the decision.');
    expect(await bridge().recordDecision!({ change: 'nope', decision: 'x' })).toBe('Not recorded: No change named "nope". Active changes: add-dark-mode, harden-auth.');
    const untagged = bridge(null);
    expect(await untagged.recordDecision!({ decision: 'x' })).toBe('Not recorded: say which change with `change` (openspec_status with change "*" lists them).');
    expect(decisions()).toEqual([]);
    expect(notified).toEqual([]);
    expect(await untagged.recordDecision!({ change: 'add-dark-mode', decision: 'Dark by default' })).toBe(DECISION_TOOL_RESULT);
    expect(log.entries(scope.id, 'add-dark-mode').decisions).toHaveLength(1);
    expect(notified).toEqual(['add-dark-mode']);
  });

  it('is not offered without a log', () => {
    const plain = openspecBridge({ runner, turns: new TurnTracker(), scope: () => scope, sessionId: 'prop', change: 'harden-auth' });
    expect(plain.recordDecision).toBeUndefined();
    expect(plain.recordCorrection).toBeUndefined();
  });
});

describe('record_correction', () => {
  it('refuses an invalid call with the categories it takes', async () => {
    const text = await bridge().recordCorrection!({ args: { summary: 'Null check', category: 'typo' } });
    expect(text).toMatch(/^Not recorded: /);
    expect(text).toContain('bug, missed-requirement, wrong-assumption, spec-gap, test-gap, integration, convention, other');
    expect(log.entries(scope.id, 'harden-auth').corrections).toEqual([]);
  });

  it('records a valid correction with the session and its stage', async () => {
    const text = await bridge().recordCorrection!({ args: { summary: 'Null check missing', fix: 'Added a guard', category: 'bug', noticed_by: 'copilot', files: ['src/a.ts'] } });
    expect(text).toBe(CORRECTION_TOOL_RESULT);
    expect(log.entries(scope.id, 'harden-auth').corrections).toEqual([expect.objectContaining({
      change: 'harden-auth', stage: 'Propose', sessionId: 'prop', summary: 'Null check missing', fix: 'Added a guard', category: 'bug', noticedBy: 'agent', files: ['src/a.ts'],
    })]);
    expect(notified).toEqual(['harden-auth']);
    expect(await bridge().recordCorrection!({ change: 'nope', args: { summary: 's', fix: 'f' } })).toMatch(/^Not recorded: No change named "nope"/);
  });
});

describe('the bridge with custom stages', () => {
  const sonar = { name: 'SonarQube', task: 'Scan {change} and keep the settings in {env folder}.', check: true };

  it('offers the folder\'s custom stages and names them when a stage is unknown', async () => {
    const tools = openspecBridge({
      runner, turns: new TurnTracker(), scope: () => scope, sessionId: 'orch', change: 'harden-auth',
      stages: () => mergeStages([], parseCustomStages([sonar]), [SUMMARY_STAGE]),
    });
    expect(tools.stages).toEqual(expect.arrayContaining(['Summary', 'SonarQube', 'Open PR']));
    expect(await tools.runStage({ stage: 'Deploy', name: 'x' })).toMatch(/^Not started: "Deploy" is not a stage\. Stages: .*Archive, Summary, SonarQube\.$/);
  });

  it('runs a custom check of the folder in a Checks session, its prompt naming the env folder it creates', async () => {
    state.setCustomStages([sonar]);
    const tools = openspecBridge({ runner, turns: new TurnTracker(), scope: () => scope, sessionId: 'orch', change: 'harden-auth', stages: () => state.stages(scope.id) });
    expect(await tools.runStage({ stage: 'sonarqube' })).toMatch(/^Started a Checks session for harden-auth \(session s1\) running SonarQube in parallel\./);
    expect(created[0]!.openspec).toMatchObject({ change: 'harden-auth', stage: 'Checks', checks: ['SonarQube'] });
    // The check's own prompt is composed when the Checks session calls run_checks.
    const plan = await runner.prepareChecks(scope, root, readSchema(root), 'harden-auth', { checks: ['sonarqube'] }, 's1');
    if ('error' in plan) throw new Error(plan.error);
    const env = path.join(data, 'env', scope.id, 'harden-auth');
    expect(plan.checks[0]!.prompt).toContain(`Scan harden-auth and keep the settings in ${env}.`);
    expect(fs.existsSync(env)).toBe(true);
  });
});

describe('the log in the digest', () => {
  const changeLog = () => buildChangeLog({
    change: 'harden-auth',
    sessions: [summary({ id: 'prop', openspec: { change: 'harden-auth', stage: 'Propose' } })],
    questionsOf: () => QUESTIONS,
    decisions: [
      { id: 'd1', change: 'harden-auth', stage: 'Propose', sessionId: 'prop', questionId: 'q1', question: null, text: '10 minutes', reason: null, at: '2026-12-08T11:00:00Z' },
      { id: 'd2', change: 'harden-auth', stage: 'Apply', sessionId: null, questionId: null, question: 'Cache size?', text: '256 MB', reason: null, at: '2026-12-08T12:00:00Z' },
    ],
    corrections: [
      { id: 'c1', change: 'harden-auth', stage: 'Apply', sessionId: null, summary: 's', cause: '', fix: 'f', category: 'bug', noticedBy: 'user', files: [], at: '2026-12-08T13:00:00Z' },
      { id: 'c2', change: 'harden-auth', stage: 'Apply', sessionId: null, summary: 's2', cause: '', fix: 'f', category: 'spec-gap', noticedBy: 'agent', files: [], at: '2026-12-08T14:00:00Z' },
      { id: 'c3', change: 'harden-auth', stage: 'Apply', sessionId: null, summary: 's3', cause: '', fix: 'f', category: 'bug', noticedBy: 'agent', files: [], at: '2026-12-08T15:00:00Z' },
    ],
  });

  it('lists the decisions newest first and counts the corrections by kind', () => {
    expect(logLines(changeLog())).toEqual([
      'Questions and decisions (3, newest first):\n'
        + '- "Cache size?" → 256 MB (Apply)\n'
        + '- "Which token lifetime?" → 10 minutes (Propose)\n'
        + '- "Lock accounts after failures?" → After 5 (Propose)',
      'Corrections after the first implementation: 3 (Bug, Spec gap).',
    ]);
    expect(logLines(null)).toEqual([]);
  });

  it('is part of a change\'s digest', async () => {
    const schema = readSchema(root);
    const detail = await runner.detail(scope, root, schema, 'harden-auth');
    const checks = await runner.checks(scope, root, schema, 'harden-auth');
    const text = changeDigest({ detail, checks: checks.checks, code: checks.code, log: changeLog() });
    expect(text).toContain('Questions and decisions (3, newest first):\n- "Cache size?" → 256 MB (Apply)');
    expect(text).toContain('Corrections after the first implementation: 3 (Bug, Spec gap).');
    expect(changeDigest({ detail, checks: checks.checks, code: checks.code })).not.toContain('Questions and decisions');
  });

  it('reaches openspec_status through the changeLog dependency', async () => {
    const tools = openspecBridge({
      runner, turns: new TurnTracker(), scope: () => scope, sessionId: 'orch', change: 'harden-auth', changeLog: async () => changeLog(),
    });
    expect(await tools.status({})).toContain('Questions and decisions (3, newest first)');
    const failing = openspecBridge({
      runner, turns: new TurnTracker(), scope: () => scope, sessionId: 'orch', change: 'harden-auth', changeLog: async () => { throw new Error('boom'); },
    });
    const text = await failing.status({});
    expect(text).toContain('## OpenSpec change `harden-auth`');
    expect(text).not.toContain('Questions and decisions');
  });
});
