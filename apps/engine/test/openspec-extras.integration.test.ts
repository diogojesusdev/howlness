import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChangeDetail, ChangeLog, ChecksReport, ChecksRunResult, OpenSpecConfigPayload, OpenSpecOverview, Question, Scope, SessionSummary } from '@howlness/protocol';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';
import { copyFixture } from './openspec/fixtures.js';
import { removeTempDir } from './helpers/tmp.js';

/**
 * Phase 4 (4.4-4.9) on a booted engine with the mock model: a custom check
 * stage joins the Checks strip and starts a tagged session, a decision and a
 * correction recorded through the tools land in the change's log next to an
 * answered question, the cost of a change's sessions is added up per step,
 * the human summary goes out of date when the artifacts change, and quick
 * archive is refused while another session of the change runs.
 */
let harness: Harness;
let store = '';
let scope: Scope;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const base = () => `/api/scopes/${scope.id}/openspec`;
const call = (tool: string, args: Record<string, unknown>) => `[call ${tool} ${JSON.stringify(args)}]`;
const detail = (change: string) => harness.api<ChangeDetail>('GET', `${base()}/changes/${change}`);
const changeLog = (change: string) => harness.api<ChangeLog>('GET', `${base()}/changes/${change}/log`);

async function questionOf(sessionId: string): Promise<Question> {
  return harness.waitFor(async () => {
    const chat = await harness.api<{ questions: Question[] }>('GET', `/api/sessions/${sessionId}/chat`);
    return chat.questions.find((question) => !question.answeredAt) ?? null;
  }, 60_000);
}

describe('OpenSpec extras (engine)', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort());
    store = copyFixture('tdd-store');
    // A change that is ready to archive: every task done and verify.md written.
    const changes = path.join(store, 'openspec', 'changes');
    fs.cpSync(path.join(changes, 'harden-auth'), path.join(changes, 'ready-change'), { recursive: true });
    const tasks = path.join(changes, 'ready-change', 'tasks.md');
    fs.writeFileSync(tasks, fs.readFileSync(tasks, 'utf8').replace(/\[ \]/g, '[x]'));
    fs.writeFileSync(path.join(changes, 'ready-change', 'verify.md'), '# Verify\n\nAll good.\n');
    fs.cpSync(path.join(changes, 'harden-auth'), path.join(changes, 'cleared-cost'), { recursive: true });
    scope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: store });
    // The code stages need a repo picked for the change: this store's own folder is its target here.
    await harness.api('PUT', `/api/scopes/${scope.id}/openspec/changes/harden-auth/repos`, { repos: [{ kind: 'folder', path: store }] });
  }, 90_000);

  afterAll(async () => {
    await harness?.stop();
    if (store) removeTempDir(store);
  });

  it('runs a custom check stage from the Checks strip in a Checks session, with its own task', async () => {
    const saved = await harness.api<OpenSpecConfigPayload>('PUT', '/api/openspec/config', {
      customStages: [{ name: 'Lint check', step: 'Apply', task: 'Lint the code of {change} in {target repos}.', check: true, icon: '🧹' }],
    });
    expect(saved.customStages.map((stage) => stage.name)).toEqual(['Lint check']);
    expect(saved.stages.find((stage) => stage.name === 'Lint check')).toMatchObject({ custom: 'global', check: true, step: 'Apply' });

    await expect(harness.api('PUT', '/api/openspec/config', { customStages: [{ name: 'Apply', task: 'x' }] })).rejects.toThrow(/400.*built-in stage/);

    const report = await harness.api<ChecksReport>('GET', `${base()}/changes/harden-auth/checks`);
    // Every check is its own row (ADR-0090): the built-in ones, SonarQube (on by default) and a custom check stage.
    expect(report.checks.map((check) => check.name)).toEqual(['E2E Validation', 'Code review', 'Code security', 'Code quality', 'SonarQube', 'Lint check']);
    expect(report.checks.find((check) => check.name === 'Lint check')).toMatchObject({ icon: '🧹', enabled: true, run: { kind: 'never' } });

    const run = await harness.api<ChecksRunResult>('POST', `${base()}/changes/harden-auth/checks`, { names: ['Lint check'] });
    expect(run.refused).toEqual([]);
    const checks = run.started[0]!;
    expect(checks).toMatchObject({ title: 'Checks · harden-auth', openspec: { change: 'harden-auth', stage: 'Checks', checks: ['Lint check'] } });
    const prompt = await waitForItem(harness, checks.id, (item) => item.kind === 'user');
    expect(prompt.text).toContain('Call run_checks once with checks ["lint-check"] and change "harden-auth"');

    // Its sub-agent works from the stage's own task: [echo] makes the mock answer with its prompt, kept in the report.
    await harness.api('POST', `/api/sessions/${checks.id}/message`, { text: call('run_checks', { checks: ['lint-check'], change: 'harden-auth', notes: '[echo]' }) });
    await waitForItem(harness, checks.id, (item) => item.kind === 'tool' && item.name === 'run_checks' && item.resultText !== undefined, 60_000);
    const lint = await harness.waitFor(async () => {
      const after = await harness.api<ChecksReport>('GET', `${base()}/changes/harden-auth/checks`);
      const found = after.checks.find((check) => check.name === 'Lint check');
      return found?.result?.report && !found.running ? found : null;
    }, 60_000);
    const { text } = await harness.api<{ text: string }>('GET', `${base()}/changes/harden-auth/reviews/${lint.result!.report}`);
    expect(text).toContain('Lint the code of harden-auth in ');

    // The stage button is there too.
    expect((await detail('harden-auth')).actions.find((action) => action.name === 'Lint check')).toMatchObject({ step: 'Apply', icon: '🧹' });
  }, 120_000);

  it('logs an answered question, and a decision and a correction recorded through the tools', async () => {
    // A Review session asks a question, and the user answers it.
    const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/add-dark-mode/stages/Review`, { notes: '[ask]' });
    const question = await questionOf(session.id);
    await harness.api('POST', `/api/sessions/${session.id}/answer`, { questionId: question.id, answer: 'The focused change (recommended)' });

    // The change's Workspace Master settles another question and records a fix.
    const { session: workspaceMaster } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/add-dark-mode/change-master`, {});
    await harness.api('POST', `/api/sessions/${workspaceMaster.id}/message`, {
      text: call('record_decision', { question: 'Which theme is the default?', decision: 'Follow the OS setting', reason: 'Most users expect it' }),
    });
    const decided = await waitForItem(harness, workspaceMaster.id, (item) => item.kind === 'tool' && item.name === 'record_decision' && item.resultText !== undefined, 60_000);
    expect(decided.resultText).toBe('The decision was recorded in the change\'s log. Continue with your task.');
    await harness.api('POST', `/api/sessions/${workspaceMaster.id}/message`, {
      text: call('record_correction', { summary: 'Dark mode ignored the high-contrast setting', fix: 'Read the contrast preference too', category: 'missed-requirement', noticed_by: 'user' }),
    });
    await waitForItem(harness, workspaceMaster.id, (item) => item.kind === 'tool' && item.name === 'record_correction' && item.resultText !== undefined, 60_000);

    const log = await harness.waitFor(async () => {
      const next = await changeLog('add-dark-mode');
      return next.steps[0]!.questions.length >= 2 && next.corrections.length ? next : null;
    }, 60_000);
    const propose = log.steps[0]!;
    expect(propose.questions.map((item) => [item.question, item.decision?.text ?? item.answer])).toEqual([
      ['Which approach should I take for the change?', 'The focused change (recommended)'],
      ['Which theme is the default?', 'Follow the OS setting'],
    ]);
    expect(propose.markdown).toContain('### add-dark-mode · Propose: questions and answers');
    expect(propose.markdown).toContain('2. **Which theme is the default?**\n   → Follow the OS setting');
    expect(log.corrections[0]).toMatchObject({ summary: 'Dark mode ignored the high-contrast setting', category: 'missed-requirement', categoryLabel: 'Missed requirement' });
    expect(log.correctionsMarkdown).toContain('(Missed requirement, noticed by the user)');

    // Mock sessions cost something: the Review session counts for Propose.
    const cost = (await detail('add-dark-mode')).cost!;
    expect(cost.steps[0]!.usd).toBeGreaterThan(0);
    expect(cost.total).toBeGreaterThanOrEqual(cost.steps[0]!.usd);
  }, 180_000);

  it('starts the Summary with the sources hash, and shows it out of date once the artifacts change', async () => {
    const before = await detail('harden-auth');
    expect(before.humanSummary).toMatchObject({ exists: false, stale: false, path: 'openspec/changes/harden-auth/summary.md' });
    const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/harden-auth/stages/Summary`, {});
    expect(session).toMatchObject({ openspec: { change: 'harden-auth', stage: 'Summary' }, skills: ['openspec-human-summary'] });
    const prompt = await waitForItem(harness, session.id, (item) => item.kind === 'user');
    expect(prompt.text).toContain('openspec/changes/harden-auth/summary.md');
    expect(prompt.text).toContain(`<!-- sources: ${before.humanSummary!.sourceHash} -->`);

    const file = path.join(store, 'openspec', 'changes', 'harden-auth', 'summary.md');
    fs.writeFileSync(file, `# harden-auth: Harden authentication\n\n## At a glance\nSafer logins.\n\n<!-- sources: ${before.humanSummary!.sourceHash} -->\n`);
    expect((await detail('harden-auth')).humanSummary).toMatchObject({ exists: true, stale: false });
    fs.appendFileSync(path.join(store, 'openspec', 'changes', 'harden-auth', 'proposal.md'), '\nOne more line.\n');
    expect((await detail('harden-auth')).humanSummary).toMatchObject({ exists: true, stale: true });
  }, 120_000);

  it('refuses quick archive while another session of the change runs', async () => {
    const { session } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/ready-change/stages/Sync`, { notes: '[ask]' });
    await questionOf(session.id);
    await expect(harness.api('POST', `${base()}/changes/ready-change/archive`, {}))
      .rejects.toThrow(/409: Quick archive cannot run: waits until the other sessions of this change finish/);
    expect(fs.existsSync(path.join(store, 'openspec', 'changes', 'ready-change'))).toBe(true);
  }, 120_000);

  it('resets a cleared session\'s own cost while keeping its spend in its change total, even after every session is gone', async () => {
    const { session: master } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/cleared-cost/change-master`, {});
    await harness.api('POST', `/api/sessions/${master.id}/message`, {
      text: call('record_decision', { question: 'Which cache?', decision: 'In memory', reason: 'Simple enough' }),
    });
    await waitForItem(harness, master.id, (item) => item.kind === 'tool' && item.name === 'record_decision' && item.resultText !== undefined, 60_000);

    const before = (await detail('cleared-cost')).cost!;
    expect(before.total).toBeGreaterThan(0);
    expect(before.sessions?.find((row) => row.id === master.id)).toMatchObject({ stage: null, usd: before.total });

    const cleared = await harness.api<{ session: SessionSummary }>('POST', `/api/sessions/${master.id}/clear-history`, {});
    expect(cleared.session).toMatchObject({ id: master.id, openspec: { change: 'cleared-cost', stage: null }, costUsd: 0, tokens: 0 });
    expect(cleared.session.credits ?? null).toBeNull();
    const afterClear = (await detail('cleared-cost')).cost!;
    expect(afterClear.total).toBe(before.total);
    expect(afterClear.other).toBe(before.total);
    expect(afterClear.sessions?.some((row) => row.id === master.id)).toBe(false);
    expect(afterClear.sessions?.find((row) => row.removed)).toMatchObject({ title: 'Deleted sessions', stage: null, usd: before.total });
    // The rail Change Master card reads the overview's `spent`, which must keep the change total too.
    const overviewAfterClear = await harness.api<OpenSpecOverview>('GET', base());
    expect(overviewAfterClear.changes.find((change) => change.id === 'cleared-cost')?.spent?.usd).toBeCloseTo(before.total, 4);

    const { session: stage } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/cleared-cost/stages/Propose`, {});
    const spent = await harness.waitFor(async () => {
      const state = await harness.api<{ sessions: SessionSummary[] }>('GET', '/api/state');
      const current = state.sessions.find((item) => item.id === stage.id);
      return current && current.state === 'idle' && current.costUsd > 0 ? current : null;
    }, 60_000);
    const withStage = (await detail('cleared-cost')).cost!;
    expect(withStage.total).toBeCloseTo(before.total + spent.costUsd, 4);

    await harness.api('DELETE', `/api/sessions/${stage.id}`);
    const afterDelete = (await detail('cleared-cost')).cost!;
    expect(afterDelete.total).toBe(withStage.total);
    expect(afterDelete.sessions?.filter((row) => row.id)).toEqual([]);
    expect(afterDelete.sessions?.find((row) => row.removed)).toMatchObject({ title: 'Deleted sessions', usd: withStage.total });
    const overviewAfterDelete = await harness.api<OpenSpecOverview>('GET', base());
    expect(overviewAfterDelete.changes.find((change) => change.id === 'cleared-cost')?.spent?.usd).toBeCloseTo(withStage.total, 4);
  }, 180_000);
});
