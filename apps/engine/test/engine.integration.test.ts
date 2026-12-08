import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startEngine, waitForItem, type Harness, type TimelineLike } from './helpers/engine.js';

/**
 * The whole engine surface, on one booted engine with the deterministic mock
 * provider: sessions, questions, quotes, cancellation, retry, steering,
 * attachments, sub-agents, the orchestrator and worktrees.
 *
 * One `startEngine` for the file keeps the suite fast: PI's import alone costs
 * several seconds, so every extra boot is expensive.
 */
let harness: Harness;
let scopeId = '';

async function createSession(prompt: string, extra: Record<string, unknown> = {}): Promise<{ id: string; branch?: string | null; worktree?: string | null }> {
  return harness.api('POST', `/api/scopes/${scopeId}/sessions`, { prompt, title: prompt.slice(0, 40), ...extra });
}

async function chat(id: string): Promise<{ items: TimelineLike[]; metrics: { costUsd: number; contextTokens: number }; questions: Array<{ id: string; question: string; answeredAt?: string | null; answer?: string }> }> {
  return harness.api('GET', `/api/sessions/${id}/chat`);
}

async function waitForAssistant(id: string, timeoutMs = 30_000): Promise<TimelineLike> {
  return waitForItem(harness, id, (item) => item.kind === 'assistant', timeoutMs);
}

describe('engine and chat flows (mock provider)', () => {
  beforeAll(async () => {
    harness = await startEngine(8791);
    const scope = await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace });
    scopeId = scope.id;
  }, 90_000);

  afterAll(() => harness?.stop());

  it('streams an answer with usage and cost', async () => {
    const session = await createSession('Say hello in the mock provider.');
    const assistant = await waitForAssistant(session.id);
    expect(assistant.text).toContain('mock provider');
    const data = await chat(session.id);
    expect(data.metrics.costUsd).toBeGreaterThan(0);
    expect(data.metrics.contextTokens).toBeGreaterThan(0);
  }, 60_000);

  it('asks a question and continues after the answer', async () => {
    const session = await createSession('[ask] Which approach should I take?');
    const question = await harness.waitFor(async () => {
      const data = await chat(session.id);
      return data.questions.find((item) => !item.answeredAt) ?? null;
    });
    expect(question.question).toContain('Which approach');

    await harness.api('POST', `/api/sessions/${session.id}/answer`, { questionId: question.id, answer: 'The focused change' });
    const answered = await harness.waitFor(async () => {
      const data = await chat(session.id);
      return data.questions.find((item) => item.id === question.id && item.answeredAt) ?? null;
    });
    expect(answered.answer).toBe('The focused change');
  }, 60_000);

  it('stores quotes on the first and on later messages', async () => {
    const session = await createSession('Explain the quote handling.', { quotes: ['the first quoted line'] });
    const first = await waitForItem(harness, session.id, (item) => item.kind === 'user');
    expect(first.quotes).toEqual(['the first quoted line']);

    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: 'And this one?', quotes: ['second quote', 'third quote'] });
    await harness.waitFor(async () => {
      const users = (await chat(session.id)).items.filter((item) => item.kind === 'user');
      return users.length >= 2 ? users : null;
    });
    const users = (await chat(session.id)).items.filter((item) => item.kind === 'user');
    expect(users[1]!.quotes).toEqual(['second quote', 'third quote']);
  }, 60_000);

  it('cancels a running turn, keeps it as a cancelled message and deletes it', async () => {
    const session = await createSession('[slow] stream until I stop you');
    await harness.waitFor(async () => {
      const state = await harness.api<{ sessions: Array<{ id: string; state: string }> }>('GET', '/api/state');
      return state.sessions.find((item) => item.id === session.id && item.state === 'running') ?? null;
    });
    await harness.api('POST', `/api/sessions/${session.id}/abort`, {});

    const cancelled = await waitForItem(harness, session.id, (item) => item.kind === 'cancelled');
    expect(cancelled.text).toContain('[slow]');
    const deleted = await harness.api<{ removed: boolean }>('DELETE', `/api/sessions/${session.id}/timeline/${cancelled.id}`);
    expect(deleted.removed).toBe(true);
    expect((await chat(session.id)).items.some((item) => item.kind === 'cancelled')).toBe(false);
  }, 60_000);

  it('retries the last prompt after a completed turn', async () => {
    const session = await createSession('A quick prompt.');
    await waitForAssistant(session.id);
    const before = (await chat(session.id)).items.filter((item) => item.kind === 'assistant').length;
    await harness.api('POST', `/api/sessions/${session.id}/retry`, {});
    const after = await harness.waitFor(async () => {
      const count = (await chat(session.id)).items.filter((item) => item.kind === 'assistant').length;
      return count > before ? count : null;
    });
    expect(after).toBeGreaterThan(before);
  }, 60_000);

  it('queues a steering message into the running turn', async () => {
    const session = await createSession('[slow] keep going');
    await harness.waitFor(async () => {
      const state = await harness.api<{ sessions: Array<{ id: string; state: string }> }>('GET', '/api/state');
      return state.sessions.find((item) => item.id === session.id && item.state === 'running') ?? null;
    });
    await harness.api('POST', `/api/sessions/${session.id}/steer`, { text: 'also mention the tests' });
    const steered = await waitForItem(harness, session.id, (item) => item.kind === 'user' && (item.text ?? '').includes('also mention the tests'));
    expect(steered.text).toContain('also mention the tests');
    await harness.api('POST', `/api/sessions/${session.id}/abort`, {});
  }, 60_000);

  it('accepts an attachment and serves session files', async () => {
    const upload = await fetch(`${harness.base}/api/attachments`, {
      method: 'POST',
      headers: { authorization: `Bearer ${harness.token}`, 'content-type': 'text/plain', 'x-filename': encodeURIComponent('notes.txt') },
      body: 'some notes for the agent',
    });
    expect(upload.ok).toBe(true);
    const attachment = await upload.json() as { id: string; name: string; kind: string };
    expect(attachment.kind).toBe('text');

    const session = await createSession('Read the notes.', { attachments: [attachment] });
    const user = await waitForItem(harness, session.id, (item) => item.kind === 'user');
    expect(user.attachments?.[0]?.name).toBe('notes.txt');

    const file = await harness.api<{ content: string }>('GET', `/api/sessions/${session.id}/file?path=${encodeURIComponent('README.md')}`);
    expect(file.content).toContain('# demo');
  }, 60_000);

  it('runs a delegated sub-agent session and reports back to the parent', async () => {
    const session = await createSession('[sub] explore and report');
    await harness.waitFor(async () => {
      const state = await harness.api<{ sessions: Array<{ id: string; parentId?: string | null }> }>('GET', '/api/state');
      return state.sessions.find((item) => item.parentId === session.id) ?? null;
    }, 45_000);
    const items = (await chat(session.id)).items;
    expect(items.some((item) => item.kind === 'subagent')).toBe(true);
  }, 90_000);

  it('lets an orchestrator start a session in its scope', async () => {
    const orchestrator = await createSession('[orch] start the work', { kind: 'orchestrator', title: 'Orchestrator' });
    const child = await harness.waitFor(async () => {
      const state = await harness.api<{ sessions: Array<{ id: string; launchedBy?: string | null }> }>('GET', '/api/state');
      return state.sessions.find((item) => item.launchedBy === orchestrator.id) ?? null;
    }, 45_000);
    expect(child.launchedBy).toBe(orchestrator.id);
  }, 90_000);

  it('creates an isolated git worktree for a session', async () => {
    const repoDir = path.join(harness.workspace, 'repo');
    fs.mkdirSync(repoDir, { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'index.js'), 'console.log(1)\n');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repoDir, encoding: 'utf8' });
    git('init', '-q');
    git('add', '-A');
    git('-c', 'user.email=dev@example.com', '-c', 'user.name=dev', 'commit', '-qm', 'initial');

    const repoScope = await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: repoDir });
    const session = await harness.api<{ branch?: string | null; worktree?: string | null }>('POST', `/api/scopes/${repoScope.id}/sessions`, {
      prompt: 'Do the work in a worktree.',
      title: 'Worktree session',
      worktree: true,
    });
    expect(session.branch).toMatch(/^howl\/TASK-/);
    expect(session.worktree).toBeTruthy();
    expect(fs.existsSync(session.worktree!)).toBe(true);
  }, 90_000);
});
