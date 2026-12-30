import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { EngineEvent } from '@howlness/protocol';
import { startEngine, waitForItem, type Harness, type TimelineLike } from './helpers/engine.js';
import { chat, createScope, createSession, freePort, harness, privatePlanPrompts, type QueueResult, scopeId, token, useEngine, waitForAssistant, waitForQuestion } from './helpers/engine-chat.js';

/** Answers, questions, secrets, attachments and next steps, on one booted engine with the deterministic mock provider. */
describe('engine and chat flows (mock provider)', () => {
  useEngine();

  it('previews explicit file references across added folders without widening the ordinary file route', async () => {
    const source = await createScope('file-reference-source');
    const destination = await createScope('file-reference-destination');
    const full = path.join(harness.workspace, 'file-reference-destination', 'action.yml');
    fs.writeFileSync(full, 'shared action\ncache hit\n');
    const query = `path=${encodeURIComponent(full)}`;
    expect(await harness.api('GET', `/api/scopes/${source}/referenced-file?${query}`)).toMatchObject({
      scopeId: destination, path: 'action.yml', content: 'shared action\ncache hit\n', unavailable: false,
    });
    await expect(harness.api('GET', `/api/scopes/${source}/file?${query}`)).rejects.toThrow(/outside/);
    const outside = path.join(path.dirname(harness.workspace), 'not-added', 'action.yml');
    const unavailable = await harness.api<Record<string, unknown>>('GET', `/api/scopes/${source}/referenced-file?path=${encodeURIComponent(outside)}`);
    expect(unavailable).toMatchObject({ scopeId: null, absolutePath: outside, unavailable: true });
    expect(unavailable).not.toHaveProperty('content');
  });

  it('streams an answer with usage and cost', async () => {
    type SpendState = { todaySpend: { usd: number }; todaySpendByBackend?: Record<string, { usd: number }> };
    const before = await harness.api<SpendState>('GET', '/api/state');
    const session = await createSession('Say hello in the mock provider.');
    const backend = session.backend ?? 'openrouter';
    const assistant = await waitForAssistant(session.id);
    expect(assistant.text).toContain('mock provider');
    const data = await chat(session.id);
    expect(data.metrics.costUsd).toBeGreaterThan(0);
    expect(data.metrics.contextTokens).toBeGreaterThan(0);
    const state = await harness.waitFor(async () => {
      const current = await harness.api<SpendState>('GET', '/api/state');
      return current.todaySpend.usd > before.todaySpend.usd ? current : null;
    });
    expect(state.todaySpend.usd - before.todaySpend.usd).toBeCloseTo(data.metrics.costUsd, 6);
    const backendUsd = (spent: SpendState): number => spent.todaySpendByBackend?.[backend]?.usd ?? 0;
    expect(backendUsd(state) - backendUsd(before)).toBeCloseTo(data.metrics.costUsd, 6);
  }, 60_000);

  it('publishes the session\'s context window with every usage, so the chat keeps its bar', async () => {
    const socket = new WebSocket(`${harness.base.replace('http', 'ws')}/events?token=${harness.token}`);
    const events: EngineEvent[] = [];
    socket.on('message', (data) => events.push(JSON.parse(String(data)) as EngineEvent));
    await new Promise<void>((resolve, reject) => {
      socket.once('open', () => resolve());
      socket.once('error', reject);
    });
    try {
      const session = await createSession('Say hello again in the mock provider.');
      await waitForAssistant(session.id);
      const { metrics } = await chat(session.id);
      expect(metrics.contextWindow).toBeGreaterThan(0);
      const contexts = () => events.filter((event): event is Extract<EngineEvent, { type: 'context' }> => event.type === 'context' && event.sessionId === session.id);
      // The event lands just after the reply it belongs to, so wait for it rather than reading the buffer once.
      await harness.waitFor(async () => contexts()[0] ?? null);
      const spend = await harness.waitFor(async () => events.find((event): event is Extract<EngineEvent, { type: 'today-spend' }> => event.type === 'today-spend') ?? null);
      expect(spend.spend.usd).toBeGreaterThan(0);
      expect(spend.byBackend?.[session.backend ?? 'openrouter']?.usd).toBeGreaterThan(0);
      // A PI usage record knows the tokens used but not the window: publishing null there took the window away from
      // the chat, which draws its "Context N%" bar from it, so the bar vanished after the first answer.
      for (const event of contexts()) {
        expect(event.size).toBe(metrics.contextWindow);
        expect(event.used).toBeGreaterThan(0);
      }
    } finally {
      socket.close();
    }
  }, 60_000);

  it('keeps the model\'s reasoning in its own item and out of the reply', async () => {
    const session = await createSession('[think] what does this repository do?');
    const thinking = await waitForItem(harness, session.id, (item) => item.kind === 'thinking');
    expect(thinking.text).toContain('Reading the request');
    const assistant = await waitForAssistant(session.id);
    expect(assistant.text).toContain('You said:');
    expect(assistant.text).not.toContain('Reading the request');
    // The reasoning is written ahead of the reply it led to.
    const data = await chat(session.id);
    const kinds = data.items.map((item) => item.kind);
    expect(kinds.indexOf('thinking')).toBeLessThan(kinds.indexOf('assistant'));
    // A message that only reasoned is not what the session card reports as its last result.
    const state = await harness.api<{ sessions: Array<{ id: string; lastResult?: string | null }> }>('GET', '/api/state');
    expect(state.sessions.find((item) => item.id === session.id)?.lastResult ?? '').not.toContain('Reading the request');
  }, 60_000);

  it('applies, persists and clears a PI context cap, including model switches', async () => {
    const session = await createSession('Use a smaller context.', { contextLimit: 32_000 });
    await waitForAssistant(session.id);
    const data = await harness.api<{ metrics: { contextWindow: number } }>('GET', `/api/sessions/${session.id}/chat`);
    expect(data.metrics.contextWindow).toBe(32_000);
    const configured = await harness.api<{ contextLimit: number }>('POST', `/api/sessions/${session.id}/config`, { contextLimit: 64_000 });
    expect(configured.contextLimit).toBe(64_000);
    await harness.api('POST', `/api/sessions/${session.id}/config`, { model: 'mock/mock-alt' });
    const switched = await harness.api<{ metrics: { contextWindow: number } }>('GET', `/api/sessions/${session.id}/chat`);
    expect(switched.metrics.contextWindow).toBe(64_000);
    const cleared = await harness.api<{ contextLimit: null }>('POST', `/api/sessions/${session.id}/config`, { contextLimit: null });
    expect(cleared.contextLimit).toBeNull();
    const full = await harness.api<{ metrics: { contextWindow: number } }>('GET', `/api/sessions/${session.id}/chat`);
    expect(full.metrics.contextWindow).toBe(200_000);
    await expect(harness.api('POST', `/api/sessions/${session.id}/config`, { contextLimit: 201_000 })).rejects.toThrow(/maximum/);
    await expect(createSession('Invalid cap.', { contextLimit: -1 })).rejects.toThrow(/positive/);
  }, 60_000);

  it('shows a failed provider request as an error in the chat, and the next message still runs', async () => {
    const session = await createSession('[fail] this request is refused');
    const error = await waitForItem(harness, session.id, (item) => item.kind === 'error');
    expect(error.text).toMatch(/401|key/i);
    const failed = await chat(session.id);
    expect(failed.items.some((item) => item.kind === 'assistant')).toBe(false);
    const state = await harness.api<{ sessions: Array<{ id: string; state: string }> }>('GET', '/api/state');
    expect(state.sessions.find((item) => item.id === session.id)?.state).toBe('error');

    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: 'Say hello in the mock provider.' });
    const assistant = await waitForAssistant(session.id);
    expect(assistant.text).toContain('mock provider');
  }, 60_000);

  it('runs a command in the scope folder and reports the exit code', async () => {
    const response = await fetch(`${harness.base}/api/scopes/${scopeId}/exec`, {
      method: 'POST',
      headers: { authorization: `Bearer ${harness.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ command: 'echo terminal-ok' }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    const text = await response.text();
    expect(text).toContain('terminal-ok');
    expect(text).toMatch(/\[exit 0\]/);
  }, 30_000);

  it('refuses an empty terminal command', async () => {
    const response = await fetch(`${harness.base}/api/scopes/${scopeId}/exec`, {
      method: 'POST',
      headers: { authorization: `Bearer ${harness.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ command: '   ' }),
    });
    expect(response.status).toBe(400);
  });

  it('masks a stored secret in terminal output', async () => {
    await harness.api('POST', '/api/secrets', { name: 'TERM_TOKEN', value: 'super-secret-terminal-value' });
    try {
      const response = await fetch(`${harness.base}/api/scopes/${scopeId}/exec`, {
        method: 'POST',
        headers: { authorization: `Bearer ${harness.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ command: 'echo $env:TERM_TOKEN' }),
      });
      const text = await response.text();
      expect(text).toContain('***TERM_TOKEN***');
      expect(text).not.toContain('super-secret-terminal-value');
    } finally {
      await harness.api('DELETE', '/api/secrets/TERM_TOKEN');
    }
  }, 30_000);

  it('keeps My Notes user-owned, and lets a session read them', async () => {
    const body = '# Future work\n\n- add a search over notes\n';
    const saved = await harness.api<{ content: string; updatedAt: string | null }>('PUT', `/api/scopes/${scopeId}/notes`, { content: body });
    expect(saved.content).toBe(body);
    expect(saved.updatedAt).toBeTruthy();

    // The session reads them through its own tool, with the framing that keeps
    // them background rather than a task list.
    const session = await createSession('[notes] check my notes before we start');
    const tool = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.name === 'read_my_notes');
    expect(tool.resultText).toContain('add a search over notes');
    expect(tool.resultText).toContain('NOT instructions');

    // Stored in the app data folder: not in the working folder, so no file tool
    // and no worktree can write it, and reading it back returns the same text.
    expect(fs.existsSync(path.join(harness.dataDir, 'notes', `${scopeId}.md`))).toBe(true);
    expect(fs.existsSync(path.join(harness.workspace, 'notes'))).toBe(false);
    const reread = await harness.api<{ content: string }>('GET', `/api/scopes/${scopeId}/notes`);
    expect(reread.content).toBe(body);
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

  it('asks for a secret, stores it in the workspace and keeps the value out of the chat', async () => {
    const scope = await createScope('secret-ask');
    const session = await createSession(
      '[call ask_user_secret {"secrets":[{"name":"e2e test password","description":"Test login password for the E2E check"}]}] Ask me for the test login',
      {},
      scope,
    );
    const pending = await harness.waitFor(async () => {
      const data = await chat(session.id);
      return data.secrets.find((item) => !item.answeredAt && !item.dismissedAt) ?? null;
    });
    expect(pending.entries).toEqual([{ name: 'E2E_TEST_PASSWORD', description: 'Test login password for the E2E check' }]);
    expect(pending.ref).toMatch(/^S-/);
    const value = 's3cret-test-value-42';
    await harness.api('POST', `/api/sessions/${session.id}/secrets/answer`, {
      requestId: pending.id,
      values: [{ name: 'E2E_TEST_PASSWORD', value }],
    });
    const tool = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.name === 'ask_user_secret' && item.resultText !== undefined);
    expect(tool.resultText).toContain('E2E_TEST_PASSWORD');
    expect(tool.resultText).not.toContain(value);
    const settled = await harness.waitFor(async () => {
      const data = await chat(session.id);
      return data.secrets.find((item) => item.answeredAt) ?? null;
    });
    expect(settled.saved).toEqual(['E2E_TEST_PASSWORD']);
    expect(settled.skipped).toEqual([]);
    // In the workspace's secrets for the user's eyes; never in the chat, the session files or the transcript.
    const state = await harness.api<{ secrets: Array<{ name: string }> }>('GET', `/api/secrets?scope=${scope}`);
    expect(state.secrets.map((item) => item.name)).toContain('E2E_TEST_PASSWORD');
    expect(await harness.api<{ value: string }>('GET', `/api/secrets/E2E_TEST_PASSWORD/value?scope=${scope}`)).toEqual({ value });
    expect(JSON.stringify(await chat(session.id))).not.toContain(value);
    const offending: string[] = [];
    const walk = (dir: string) => {
      for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        // The engine writes through temp files, which can be gone between the listing and the read.
        const stat = fs.statSync(full, { throwIfNoEntry: false });
        if (!stat) continue;
        if (stat.isDirectory()) walk(full);
        else if (fs.existsSync(full) && fs.readFileSync(full, 'utf8').includes(value)) offending.push(full);
      }
    };
    walk(path.join(harness.dataDir, 'sessions'));
    expect(offending).toEqual([]);
  }, 60_000);

  it('asks a batch of questions and hands the agent one result when it is submitted', async () => {
    const session = await createSession('[ask-batch] Plan the change');
    const batch = await harness.waitFor(async () => {
      const data = await chat(session.id);
      const pending = data.questions.filter((item) => !item.answeredAt && !item.dismissedAt);
      return pending.length === 3 ? pending : null;
    });
    expect(batch.map((item) => item.batchIndex)).toEqual([1, 2, 3]);
    expect(batch.map((item) => item.batchTotal)).toEqual([3, 3, 3]);
    expect(new Set(batch.map((item) => item.batchId)).size).toBe(1);

    // The wizard records answers as it moves: the call still waits, and what was typed can change.
    await harness.api('POST', `/api/sessions/${session.id}/questions/answers`, {
      answers: [
        { questionId: batch[0]!.id, answer: 'The focused change' },
        { questionId: batch[1]!.id, answer: 'Next release' },
      ],
      submit: false,
    });
    const drafted = await harness.waitFor(async () => {
      const data = await chat(session.id);
      return data.questions.find((item) => item.draftAnswer === 'The focused change') ?? null;
    });
    expect(drafted.answeredAt).toBeFalsy();
    expect((await chat(session.id)).items.some((item) => item.kind === 'tool' && item.name === 'ask_user' && item.resultText !== undefined)).toBe(false);

    // Change the first answer, leave the third blank, then submit: one tool result for the whole batch.
    await harness.api('POST', `/api/sessions/${session.id}/questions/answers`, {
      answers: [
        { questionId: batch[0]!.id, answer: 'The broad refactor' },
        { questionId: batch[1]!.id, answer: 'Next release' },
      ],
      submit: true,
    });
    const tool = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.name === 'ask_user' && item.resultText !== undefined);
    expect(tool.resultText).toContain('The user answered these 3 questions:');
    expect(tool.resultText).toContain('1. Which approach should I take for the change?');
    expect(tool.resultText).toContain('→ The broad refactor');
    expect(tool.resultText).not.toContain('The focused change');
    expect(tool.resultText).toContain('2. When should it ship?');
    expect(tool.resultText).toContain('→ Next release');
    expect(tool.resultText).toContain('3. What should the change be called?');
    expect(tool.resultText).toContain('→ (left blank)');

    // Every question of the batch settled at once, and the turn carries on after the tool result.
    const settled = await harness.waitFor(async () => {
      const data = await chat(session.id);
      return data.questions.every((item) => item.answeredAt) ? data.questions : null;
    });
    expect(settled.map((item) => item.answer)).toEqual(['The broad refactor', 'Next release', '']);
    expect(settled.every((item) => !item.draftAnswer)).toBe(true);
    await waitForAssistant(session.id);
  }, 90_000);

  it('dismisses a whole batch when the turn is stopped', async () => {
    const session = await createSession('[ask-batch] Which three?');
    await harness.waitFor(async () => {
      const data = await chat(session.id);
      return data.questions.filter((item) => !item.answeredAt && !item.dismissedAt).length === 3 ? true : null;
    });
    await harness.api('POST', `/api/sessions/${session.id}/abort`, {});
    const dismissed = await harness.waitFor(async () => {
      const data = await chat(session.id);
      return data.questions.length === 3 && data.questions.every((item) => item.dismissedAt) ? data.questions : null;
    });
    expect(dismissed.every((item) => !item.answeredAt)).toBe(true);
    const state = (await harness.api<{ sessions: Array<{ id: string; state: string; hasQuestions?: boolean }> }>('GET', '/api/state'))
      .sessions.find((item) => item.id === session.id);
    expect(state).toMatchObject({ hasQuestions: false });
  }, 90_000);

  it('holds the turn on a question and dismisses it when the turn is stopped', async () => {
    const session = await createSession('[ask] Which approach should I take?');
    await waitForQuestion(session.id);
    const summary = async () => (await harness.api<{ sessions: Array<{ id: string; state: string; hasQuestions?: boolean }> }>('GET', '/api/state'))
      .sessions.find((item) => item.id === session.id);

    // The question is the tool result: with no answer the agent has not continued.
    expect(await summary()).toMatchObject({ hasQuestions: true });
    expect((await chat(session.id)).items.some((item) => item.kind === 'assistant')).toBe(false);

    await harness.api('POST', `/api/sessions/${session.id}/abort`, {});
    const dismissed = await waitForItem(harness, session.id, (item) => item.kind === 'question' && !!item.question?.dismissedAt);
    expect(dismissed.question?.answeredAt).toBeFalsy();

    // Nothing is left waiting, so the session does not keep asking for an answer that is gone.
    const settled = await harness.waitFor(async () => {
      const state = await summary();
      return state && !state.hasQuestions ? state : null;
    });
    expect(settled.state).not.toBe('needs');

    // The stopped turn takes the next message normally.
    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: 'Never mind: take the focused change.' });
    await waitForAssistant(session.id);
  }, 90_000);

  it('settles a question left behind by a run that died with the engine', async () => {
    const first = await startEngine(await freePort());
    let second: Harness | null = null;
    try {
      const scope = await first.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: first.workspace });
      const session = await first.api<{ id: string }>('POST', `/api/scopes/${scope.id}/sessions`, { prompt: '[ask] Which approach should I take?' });
      await first.waitFor(async () => {
        const data = await first.api<{ questions: Array<{ answeredAt?: string | null }> }>('GET', `/api/sessions/${session.id}/chat`);
        return data.questions.some((item) => !item.answeredAt) ? true : null;
      });
      // The index is written debounced; the restart reads the file, not the running engine's memory.
      await first.waitFor(async () => {
        const index = JSON.parse(fs.readFileSync(path.join(first.dataDir, 'sessions', 'index.json'), 'utf8')) as Array<{ id: string }>;
        return index.some((item) => item.id === session.id) ? true : null;
      });
      await first.stop({ keep: true });

      second = await startEngine(await freePort(), { dataDir: first.dataDir, workspace: first.workspace });
      // No turn of the new process waits on that question, but the stop must still settle its card.
      await second.api('POST', `/api/sessions/${session.id}/abort`, {});
      const chat = await second.waitFor(async () => {
        const data = await second!.api<{ questions: Array<{ answeredAt?: string | null; dismissedAt?: string | null }> }>('GET', `/api/sessions/${session.id}/chat`);
        return data.questions.some((item) => item.dismissedAt) ? data : null;
      });
      expect(chat.questions.every((item) => !item.answeredAt)).toBe(true);
      const summary = (await second.api<{ sessions: Array<{ id: string; state: string; hasQuestions?: boolean }> }>('GET', '/api/state'))
        .sessions.find((item) => item.id === session.id);
      expect(summary).toMatchObject({ state: 'interrupted', hasQuestions: false });
    } finally {
      await second?.stop();
      if (!second) {
        fs.rmSync(first.dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
        fs.rmSync(first.workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      }
    }
  }, 120_000);

  it('enforces the CLI tool settings on a running session, whatever the approval mode', async () => {
    const tools = await harness.api<{ tools: Array<{ id: string; mode: string; defaultMode: string }> }>('GET', '/api/cli-tools');
    expect(tools.tools.map((tool) => `${tool.id}:${tool.mode}`)).toEqual(['kubectl:read-only', 'aws:read-only', 'gh:read-only', 'git:read-write']);
    const refused = async (setting: Record<string, string>, command: string) => {
      await harness.api('POST', '/api/cli-tools/kubectl', setting);
      const session = await createSession(`[call bash ${JSON.stringify({ command })}]`);
      const tool = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.ok === false);
      return tool.resultText ?? '';
    };
    expect(await refused({ mode: 'disabled' }, 'kubectl get pods')).toContain('disabled for sessions');
    expect(await refused({ mode: 'read-only' }, 'kubectl delete pod web')).toContain('read-only');
    await expect(harness.api('POST', '/api/cli-tools/kubectl', { mode: 'everything' })).rejects.toThrow(/mode must be/);
    await expect(harness.api('POST', '/api/cli-tools/nope', { mode: 'disabled' })).rejects.toThrow(/no CLI tool/);
    await harness.api('POST', '/api/cli-tools/kubectl', { mode: 'read-only' });
  }, 120_000);

  it('numbers attachments per session, keeps the numbers, and tells the agent what each inline reference means', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const upload = async (name: string, session: string | null) => {
      const response = await fetch(`${harness.base}/api/attachments${session ? `?session=${session}` : ''}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${harness.token}`, 'content-type': 'image/png', 'x-filename': encodeURIComponent(name) },
        body: png,
      });
      expect(response.ok).toBe(true);
      return await response.json() as { id: string; name: string; number?: number };
    };
    const token = (kind: string, id: string) => `⟦${kind}:${id}⟧`;
    fs.writeFileSync(path.join(harness.workspace, 'notes.txt'), 'hello');

    const session = await createSession('Hello there');
    await waitForAssistant(session.id);
    const first = await upload('one.png', session.id);
    const second = await upload('two.png', session.id);
    expect([first.number, second.number]).toEqual([1, 2]);

    // Two pictures in two bullets, a file, a file that is gone, and a picture number nobody uploaded.
    const text = `[echo] - bullet one ${token('att', '2')} - bullet two ${token('att', '1')} - read ${token('file', 'notes.txt')} not ${token('file', 'missing.txt')} nor ${token('att', '7')}`;
    await harness.api('POST', `/api/sessions/${session.id}/message`, { text, attachments: [first, second] });
    const echoed = await harness.waitFor(async () => {
      const data = await chat(session.id);
      return data.items.find((item) => item.kind === 'assistant' && item.text?.includes('PROMPT-END')) ?? null;
    });
    const prompt = echoed.text!;
    expect(prompt).toContain('- ⟦att:2⟧ · image #2 · two.png · image/png · 70 B (picture 2 of 2 attached to this message)');
    expect(prompt).toContain('- ⟦att:1⟧ · image #1 · one.png · image/png · 70 B (picture 1 of 2 attached to this message)');
    expect(prompt).toContain('- ⟦file:notes.txt⟧ · file · notes.txt · 5 B');
    expect(prompt).toContain('- ⟦file:missing.txt⟧ · file · BROKEN: the file does not exist any more');
    expect(prompt).toContain('- ⟦att:7⟧ · attachment · BROKEN: this session has no attachment #7');

    // The thread keeps the user's text as typed, and the attachments carry their numbers.
    const sent = (await chat(session.id)).items.find((item) => item.kind === 'user' && item.text?.includes('bullet one'));
    expect(sent?.text).toBe(text);
    expect(sent?.attachments?.map((item) => item.number)).toEqual([1, 2]);

    // A later prompt can use an earlier attachment by its number, and a new one gets the next number.
    const third = await upload('three.png', session.id);
    expect(third.number).toBe(3);
    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: `[echo] again ${token('att', '1')} and ${token('att', '3')}`, attachments: [third] });
    const again = await harness.waitFor(async () => {
      const data = await chat(session.id);
      return data.items.filter((item) => item.kind === 'assistant' && item.text?.includes('PROMPT-END') && item.text.includes('again')).at(0) ?? null;
    });
    expect(again.text).toContain('- ⟦att:1⟧ · image #1 · one.png');
    expect(again.text).toContain('- ⟦att:3⟧ · image #3 · three.png');

    // What the composer asks the engine: what a reference points at, and what the menu offers.
    const resolved = await harness.api<{ refs: Array<{ ref: { kind: string; id: string }; ok: boolean; label: string }> }>('POST', '/api/refs/resolve', {
      scope: scopeId, session: session.id, refs: [{ kind: 'att', id: '2' }, { kind: 'file', id: 'notes.txt' }, { kind: 'file', id: 'nope.txt' }, { kind: 'att', id: '9' }],
    });
    expect(resolved.refs.map((item) => item.ok)).toEqual([true, true, false, false]);
    expect(resolved.refs[0]!.label).toBe('image #2');
    const menu = await harness.api<{ candidates: Array<{ group: string; ref: { kind: string; id: string }; label: string }> }>('GET', `/api/refs/suggest?scope=${scopeId}&session=${session.id}&q=notes&groups=files`);
    expect(menu.candidates).toEqual([expect.objectContaining({ group: 'files', ref: { kind: 'file', id: 'notes.txt' } })]);
    const sessionsMenu = await harness.api<{ candidates: Array<{ ref: { kind: string; id: string } }> }>('GET', `/api/refs/suggest?scope=${scopeId}&session=${session.id}&groups=sessions`);
    expect(sessionsMenu.candidates.map((item) => item.ref.id)).toContain(session.id);
    // The composer's unsent draft travels as `att=<kind>:<number>:<name>`: only then is the attachments group worth
    // offering, and it leads an empty query because that is what the reader is writing about.
    const withoutDraft = await harness.api<{ candidates: Array<{ group: string }> }>('GET', `/api/refs/suggest?scope=${scopeId}&session=${session.id}&q=shot`);
    expect(withoutDraft.candidates.some((item) => item.group === 'attachments')).toBe(false);
    const withDraft = await harness.api<{ candidates: Array<{ group: string; ref: { kind: string; id: string }; detail?: string }> }>('GET', `/api/refs/suggest?scope=${scopeId}&session=${session.id}&q=&att=${encodeURIComponent('image:7:shot.png')}`);
    expect(withDraft.candidates[0]).toMatchObject({ group: 'attachments', ref: { kind: 'att', id: '7' }, detail: 'shot.png' });
  }, 90_000);

  it('references a workspace secret by name: the menu and the agent get the name and a usage hint, never the value', async () => {
    const value = 'vault-value-9f3a7c1e';
    const stored = await harness.api<{ secrets: Array<{ name: string }> }>('POST', '/api/secrets', { name: 'DEPLOY_TOKEN', value, scope: scopeId });
    expect(stored.secrets.map((item) => item.name)).toContain('DEPLOY_TOKEN');
    try {
      const secretRef = { kind: 'secret', id: 'DEPLOY_TOKEN' };
      const session = await createSession('Hello secret');
      await waitForAssistant(session.id);

      const menu = await harness.api<{ candidates: Array<{ group: string; ref: { kind: string; id: string }; label: string; detail?: string }> }>('GET', `/api/refs/suggest?scope=${scopeId}&session=${session.id}&q=deploy&groups=secrets`);
      expect(menu.candidates).toEqual([expect.objectContaining({ group: 'secrets', ref: secretRef, label: 'DEPLOY_TOKEN' })]);
      expect(JSON.stringify(menu)).not.toContain(value);

      const resolved = await harness.api<{ refs: Array<{ ref: { kind: string; id: string }; ok: boolean; label: string; detail?: string }> }>('POST', '/api/refs/resolve', {
        scope: scopeId, session: session.id, refs: [secretRef, { kind: 'secret', id: 'GONE_TOKEN' }],
      });
      expect(resolved.refs.map((item) => item.ok)).toEqual([true, false]);
      expect(resolved.refs[0]).toMatchObject({ label: 'DEPLOY_TOKEN' });
      expect(resolved.refs[0]!.detail).toContain('$DEPLOY_TOKEN');
      expect(resolved.refs[0]!.detail).toContain('never shown');
      expect(JSON.stringify(resolved)).not.toContain(value);

      await harness.api('POST', `/api/sessions/${session.id}/message`, { text: `[echo] use ⟦secret:DEPLOY_TOKEN⟧ please` });
      const echoed = await harness.waitFor(async () => {
        const data = await chat(session.id);
        return data.items.find((item) => item.kind === 'assistant' && item.text?.includes('PROMPT-END') && item.text.includes('use')) ?? null;
      });
      expect(echoed.text).toContain('- ⟦secret:DEPLOY_TOKEN⟧ · secret · secret `DEPLOY_TOKEN`');
      expect(echoed.text).toContain('$DEPLOY_TOKEN');
      expect(echoed.text).not.toContain(value);
    } finally {
      await harness.api('DELETE', `/api/secrets/DEPLOY_TOKEN?scope=${scopeId}`).catch(() => undefined);
    }
  }, 90_000);

  it('delivers files attached to a question answer', async () => {
    const session = await createSession('[ask] Which screenshot should I use?');
    const question = await waitForQuestion(session.id);

    // A real 1x1 PNG: PI normalises prompt images, so the bytes have to decode.
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );
    const upload = await fetch(`${harness.base}/api/attachments`, {
      method: 'POST',
      headers: { authorization: `Bearer ${harness.token}`, 'content-type': 'image/png', 'x-filename': encodeURIComponent('shot.png') },
      body: png,
    });
    expect(upload.ok).toBe(true);
    const attachment = await upload.json() as { id: string; name: string; kind: string };
    expect(attachment.kind).toBe('image');

    // Attachments-only answers are allowed: the agent gets the image and a note.
    await harness.api('POST', `/api/sessions/${session.id}/answer`, { questionId: question.id, answer: '', attachments: [attachment] });
    const answered = await harness.waitFor(async () => {
      const data = await chat(session.id);
      return data.questions.find((item) => item.id === question.id && item.answeredAt) ?? null;
    });
    expect(answered.answer).toBe('');
    expect(answered.answerAttachments?.[0]?.name).toBe('shot.png');
    // The turn continues after the tool result instead of failing on the image.
    await waitForAssistant(session.id);
  }, 60_000);

  it('offers next steps as buttons under the reply', async () => {
    const session = await createSession('[next] what now?');
    const next = await waitForItem(harness, session.id, (item) => item.kind === 'next');
    // Every step is a typed action: the legacy `here` step became send_prompt, and the typed ones were validated.
    expect(next.steps.map((step: { label: string; action: unknown }) => [step.label, step.action])).toEqual([
      ['Run the tests', { kind: 'send_prompt', prompt: 'Run the tests and report the failures' }],
      ['Run verify', { kind: 'run_check', check: 'verify' }],
      ['Commit and push', { kind: 'commit_and_push' }],
    ]);
    await waitForAssistant(session.id);
  }, 60_000);

  it('lets an agent ask for a capability: the user gets a card, nothing changes, and a settled request is refused', async () => {
    const asked = await createSession('[call request_capability {"kind":"cli","name":"kubectl","state":"read-write","reason":"Restart the stuck pod."}] asked');
    const card = await waitForItem(harness, asked.id, (item) => item.kind === 'next');
    expect(card.steps).toHaveLength(1);
    expect(card.steps[0]).toMatchObject({
      label: 'Set kubectl to read/write',
      action: { kind: 'capability', target: 'cli', name: 'kubectl', state: 'read-write' },
    });
    expect(card.steps[0].hint).toContain('including ones that change things or delete them');
    const tool = await waitForItem(harness, asked.id, (item) => item.kind === 'tool' && item.name === 'request_capability' && !!item.resultText);
    expect(tool.resultText).toContain('Nothing has changed yet');
    // the request changed nothing: kubectl still has its default mode
    const tools = await harness.api<{ tools: Array<{ id: string; mode: string }> }>('GET', '/api/cli-tools');
    expect(tools.tools.find((item) => item.id === 'kubectl')?.mode).toBe('read-only');
    await waitForAssistant(asked.id);

    const settled = await createSession('[call request_capability {"kind":"cli","name":"kubectl","state":"read-only","reason":"Look at pods."}] settled');
    const refused = await waitForItem(harness, settled.id, (item) => item.kind === 'tool' && item.name === 'request_capability' && !!item.resultText);
    expect(refused.resultText).toContain('already read-only');
    await waitForAssistant(settled.id);

    const listed = await createSession('[call list_capabilities {"kind":"cli"}] listed');
    const list = await waitForItem(harness, listed.id, (item) => item.kind === 'tool' && item.name === 'list_capabilities' && !!item.resultText);
    expect(list.resultText).toContain('kubectl: read-only (default)');
    expect(list.resultText).not.toContain('Skills');
    await waitForAssistant(listed.id);
  }, 90_000);

  it('refuses OpenSpec next steps in a folder that does not use OpenSpec', async () => {
    const session = await createSession('[next-spec] what now?');
    const tool = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.name === 'suggest_next_steps' && !!item.resultText);
    expect(tool.resultText).toContain('only works in a folder that uses OpenSpec');
    // the one valid step (the check) is still shown
    const next = await waitForItem(harness, session.id, (item) => item.kind === 'next');
    expect(next.steps.map((step: { label: string }) => step.label)).toEqual(['Verify first']);
    await waitForAssistant(session.id);
  }, 60_000);

  it.each(['openrouter', 'copilot'])('%s requires a fresh next-step check before each finish, even when no buttons are needed', async (backend) => {
    const session = await createSession('A reply with no useful follow-up', { backend });
    await waitForAssistant(session.id);
    const isCheck = (item: TimelineLike) => item.kind === 'tool' && item.name?.endsWith('suggest_next_steps');
    const before = (await chat(session.id)).items;
    expect(before.filter(isCheck)).toHaveLength(1);
    expect(before.find(isCheck)?.resultText).toContain('No buttons were shown');
    expect(before.some((item) => item.kind === 'next')).toBe(false);

    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: '[skip-next-step-check] Report the result and offer a follow-up' });
    await harness.waitFor(async () => {
      const { items } = await chat(session.id);
      return items.filter((item) => item.kind === 'assistant').length === 2 ? items : null;
    });
    const after = (await chat(session.id)).items;
    expect(after.filter(isCheck)).toHaveLength(2);
    expect(after.filter((item) => item.kind === 'user')).toHaveLength(2);
    expect(after.filter((item) => item.kind === 'assistant').map((item) => item.text)).not.toContain('NO_REPLY');
    expect(after.filter((item) => item.kind === 'next')).toEqual([expect.objectContaining({
      steps: [expect.objectContaining({ label: 'Verify the result' })],
    })]);
    expect(after.findLastIndex(isCheck)).toBeLessThan(after.findLastIndex((item) => item.kind === 'assistant'));
  }, 60_000);

  it('[quiet-answer] asks again for the answer when a real turn ended on NO_REPLY and never answered', async () => {
    const session = await createSession('[quiet-answer] Report what changed.');
    // The model went quiet once; the engine asked for the actual answer and published it.
    const answer = await waitForItem(harness, session.id, (item) => item.kind === 'assistant' && item.text === 'Here is the answer you asked for.');
    expect(answer.text).toBe('Here is the answer you asked for.');
    const { items } = await chat(session.id);
    expect(items.filter((item) => item.kind === 'assistant').map((item) => item.text)).not.toContain('NO_REPLY');
    expect(items.some((item) => item.kind === 'error')).toBe(false);
  }, 60_000);

  it('reminds a running turn through its tool results, never with an extra steered turn', async () => {
    const session = await createSession('[plan] keep the header current');
    await harness.waitFor(async () => {
      const data = await chat(session.id);
      return data.plan.todos.length === 3 ? data.plan : null;
    });
    const call = '[call read {"path":"README.md"}]';
    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: `${call} ${call} ${call} ${call} summarise the readme` });
    await harness.waitFor(async () => ((await chat(session.id)).items.some((item) => item.kind === 'assistant') ? true : null));
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    // The reminder is a line on a tool answer: no private plan turn is steered in or queued behind the turn.
    expect(privatePlanPrompts().filter((line) => line.includes('mid-turn reminder'))).toEqual([]);
    // The user's turn ends with a visible answer, never NO_REPLY.
    const answers = (await chat(session.id)).items.filter((item) => item.kind === 'assistant');
    expect(answers.some((item) => /NO_REPLY/i.test(item.text ?? ''))).toBe(false);
  }, 90_000);

  it.each(['openrouter', 'copilot'])('%s reports an unchecked reply as a failure after one correction', async (backend) => {
    const session = await createSession('[refuse-next-step-check] Finish without a tool call', { backend });
    const error = await waitForItem(harness, session.id, (item) => item.kind === 'error');
    expect(error.text).toContain('did not complete the required next-step check');
    const { items } = await chat(session.id);
    expect(items.filter((item) => item.kind === 'assistant')).toHaveLength(1);
    expect(items.filter((item) => item.kind === 'user')).toHaveLength(1);
    expect(items.some((item) => item.kind === 'next')).toBe(false);
    const { sessions } = await harness.api<{ sessions: Array<{ id: string; state: string }> }>('GET', '/api/state');
    expect(sessions.find((item) => item.id === session.id)?.state).toBe('error');
  }, 60_000);

  it('turns session ids into buttons that open them', async () => {
    const other = await createSession('A session to link to.');
    const session = await createSession(`[links] ${other.id}`);
    const links = await waitForItem(harness, session.id, (item) => item.kind === 'links');
    expect(links.sessionIds).toEqual([other.id]);
    expect(links.note).toBe('Related sessions');
  }, 60_000);

  it('keeps an image a tool returned as an attachment of its card', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );
    fs.writeFileSync(path.join(harness.workspace, 'pixel.png'), png);
    const session = await createSession('[image] pixel.png');
    const tool = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.name === 'read' && item.ok !== undefined);
    expect(tool.ok).toBe(true);
    expect(tool.images).toHaveLength(1);
    const raw = await fetch(`${harness.base}/api/attachments/${tool.images![0]!.id}/raw`, { headers: { authorization: `Bearer ${harness.token}` } });
    expect(raw.headers.get('content-type')).toBe('image/png');
    expect((await raw.arrayBuffer()).byteLength).toBeGreaterThan(0);
  }, 60_000);

  it('echoes the page id of a prompt on the timeline item its row replaces', async () => {
    const session = await createSession('Placeholder for the timeline echo');
    await waitForAssistant(session.id);
    await harness.api<QueueResult>('POST', `/api/sessions/${session.id}/message`, { text: 'prompt with a page id', clientId: 'page:timeline' });
    const item = await waitForItem(harness, session.id, (entry) => entry.kind === 'user' && entry.text === 'prompt with a page id');
    expect(item.clientId).toBe('page:timeline');
    await waitForAssistant(session.id);
  });

  it('rewinds a session to before one of its prompts and carries on from there', async () => {
    const session = await createSession('First prompt of a rewind');
    await waitForAssistant(session.id);
    const answered = (count: number) => async () => {
      const data = await chat(session.id);
      return data.items.filter((item) => item.kind === 'assistant').length >= count && !data.queue.length ? data : null;
    };
    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: 'Second prompt of a rewind' });
    await harness.waitFor(answered(2), 30_000);
    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: 'Third prompt of a rewind' });
    await harness.waitFor(answered(3), 30_000);

    const before = await chat(session.id);
    const second = before.items.find((item) => item.kind === 'user' && item.text === 'Second prompt of a rewind')!;
    const first = before.items.find((item) => item.kind === 'user' && item.text === 'First prompt of a rewind')!;
    const assistant = before.items.find((item) => item.kind === 'assistant')!;

    await expect(harness.api('POST', `/api/sessions/${session.id}/rewind`, { itemId: assistant.id })).rejects.toThrow(/Only a prompt you wrote/);
    await expect(harness.api('POST', `/api/sessions/${session.id}/rewind`, { itemId: 'nope' })).rejects.toThrow(/Only a prompt you wrote/);

    const result = await harness.api<{ removed: number }>('POST', `/api/sessions/${session.id}/rewind`, { itemId: second.id });
    expect(result.removed).toBeGreaterThan(2);
    const after = await chat(session.id);
    const texts = after.items.filter((item) => item.kind === 'user').map((item) => item.text);
    expect(texts).toEqual(['First prompt of a rewind']);
    expect(after.items.some((item) => item.id === first.id)).toBe(true);
    expect(after.items.filter((item) => item.kind === 'assistant')).toHaveLength(1);

    // The model carries on from the first exchange, and the edited prompt is the second one now.
    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: 'Second prompt, edited' });
    await harness.waitFor(answered(2), 30_000);
    const final = await chat(session.id);
    expect(final.items.filter((item) => item.kind === 'user').map((item) => item.text)).toEqual(['First prompt of a rewind', 'Second prompt, edited']);
  }, 120_000);
});
