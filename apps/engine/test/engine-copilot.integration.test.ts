import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { startEngine, waitForItem, type Harness, type TimelineLike } from './helpers/engine.js';
import { chat, createScope, createSession, freePort, harness, type QueueResult, token, useEngine, waitForAssistant } from './helpers/engine-chat.js';

/** The tests below share one engine whose backend they switch, so they only pass in order: keep them in one file. */
describe('engine with the Copilot backend (mock CLI)', () => {
  useEngine();

  /**
   * The second backend. The fake ACP server (helpers/fake-copilot-acp.mjs) speaks
   * the same wire protocol as the real `copilot --acp`, so these tests prove the
   * whole adapter: status probe, backend switch, streaming, approvals, questions,
   * stop, queueing and model switching, plus that OpenRouter sessions survive.
   */
  describe('Copilot CLI backend', () => {
    type State = {
      backend?: string;
      models: Array<{ provider: string; id: string; copilotUsage?: string | null; pricing: unknown }>;
      copilot?: { installed: boolean; signedIn: boolean; version: string | null; questions: boolean } | null;
      settings: { backend: string };
      sessions: Array<{ id: string; backend?: string; model?: string | null; state: string }>;
    };
    type CopilotChat = {
      items: TimelineLike[];
      metrics: { costUsd: number; contextTokens: number; contextWindow: number | null };
      questions: Array<{
        id: string;
        question: string;
        context?: string;
        choices: Array<{ label: string }>;
        multiple?: boolean;
        recommended?: number | null;
        batchId?: string | null;
        answeredAt?: string | null;
      }>;
      approvals: Array<{ id: string; toolName: string; title: string; decision?: string | null }>;
      capabilities?: { costUnit: string; steering: boolean; approvals: boolean; questions: boolean };
    };
    const copilotChat = (id: string) => harness.api<CopilotChat>('GET', `/api/sessions/${id}/chat`);
    const state = () => harness.api<State>('GET', '/api/state');

    it('detects the CLI, switches the backend and serves its models', async () => {
      const status = await harness.api<{ installed: boolean; signedIn: boolean; version: string | null; questions: boolean }>(
        'GET',
        '/api/copilot/status',
      );
      expect(status.installed).toBe(true);
      expect(status.signedIn).toBe(true);
      expect(status.version).toContain('1.0.115');
      expect(status.questions).toBe(true);

      await harness.api('POST', '/api/settings', { backend: 'copilot' });
      const switched = await harness.waitFor(async () => {
        const current = await state();
        return current.backend === 'copilot' && current.copilot?.signedIn ? current : null;
      });
      expect(switched.settings.backend).toBe('copilot');
      const fast = switched.models.find((model) => model.id === 'fake-fast');
      expect(fast?.provider).toBe('copilot');
      expect(fast?.copilotUsage).toBe('0.33x');
      expect(fast?.pricing).toBeNull();
      // The probe reads each model's tier sizes from the names the CLI gives them.
      expect(fast?.contextWindow).toBe(128_000);
      expect(fast?.contextSizes).toEqual({ default: 128_000, long_context: 1_000_000 });
    }, 60_000);

    it('streams a Copilot answer with token metrics and honest capabilities', async () => {
      const session = await createSession('Hello Copilot backend.');
      const assistant = await waitForAssistant(session.id);
      expect(assistant.text).toContain('fake Copilot backend');
      const data = await copilotChat(session.id);
      expect(data.metrics.costUsd).toBe(0);
      // The context is the CLI's `usage_update` (1500 of 128000). The turn's usage total (200 input) sums
      // every model call, so it must not replace it.
      expect(data.metrics.contextTokens).toBe(1500);
      expect(data.metrics.contextWindow).toBe(128_000);
      expect(data.capabilities?.costUnit).toBe('credits');
      expect(data.capabilities?.steering).toBe(false);
      expect(data.capabilities?.approvals).toBe(true);
      const summary = (await state()).sessions.find((item) => item.id === session.id);
      expect(summary?.backend).toBe('copilot');
      expect(summary?.model).toContain('copilot/');
    }, 60_000);

    it('receives Copilot messages privately while running and hands them off without interrupting or reordering user prompts', async () => {
      const team = await createScope('copilot-inbox');
      await harness.api('POST', '/api/settings', { backend: 'openrouter' });
      let sender: { id: string };
      try {
        sender = await createSession('Ready to send a private message', {}, team);
      } finally {
        await harness.api('POST', '/api/settings', { backend: 'copilot' });
      }
      await waitForAssistant(sender.id);
      const target = await createSession('[slow] keep this Copilot turn running', {}, team);
      const post = (text: string) => harness.api<QueueResult>('POST', `/api/sessions/${target.id}/message`, { text });
      const first = await post('Human first');
      const second = await post('Human second');
      expect([first.queued, second.queued]).toEqual([true, true]);
      const send = (text: string) => `[call message_session ${JSON.stringify({ session_id: target.id, text })}]`;
      await harness.api('POST', `/api/sessions/${sender.id}/message`, { text: `${send('Private first')} ${send('Private second')}` });
      const receipts = await harness.waitFor(async () => {
        const tools = (await chat(sender.id)).items.filter((item) => item.name === 'message_session' && item.resultText);
        return tools.length === 2 ? tools : null;
      });
      expect(receipts.map((item) => item.resultText)).toEqual([
        expect.stringContaining("private inbox. The model has not read it yet"),
        expect.stringContaining("private inbox. The model has not read it yet"),
      ]);
      expect((await chat(target.id)).queue.map((item) => item.text)).toEqual(['Human first', 'Human second']);
      expect((await state()).sessions.find((item) => item.id === target.id)).toMatchObject({ state: 'running', queued: 2 });
      await harness.api('POST', `/api/sessions/${target.id}/queue/order`, { ids: [second.item!.id, first.item!.id] });

      await waitForItem(harness, target.id, (item) => item.kind === 'user' && item.text === 'Human first');
      const items = (await chat(target.id)).items;
      const handling = items.filter((item) => item.kind === 'user').slice(1);
      expect(handling.map((item) => item.text)).toEqual(['Private first', 'Private second', 'Human second', 'Human first']);
      for (const item of handling.slice(0, 2)) expect(item).toMatchObject({ from: 'session', sender: { sessionId: sender.id } });
      const originalAnswer = items.findIndex((item) => item.kind === 'assistant' && item.text === 'Slow turn finished.');
      expect(originalAnswer).toBeGreaterThanOrEqual(0);
      expect(originalAnswer).toBeLessThan(items.indexOf(handling[0]!));
      expect(items.some((item) => item.kind === 'cancelled')).toBe(false);
    }, 60_000);

    it('delivers a file a message points at to a running Copilot session once its turn ends', async () => {
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
      const team = await createScope('copilot-inbox-files');
      await harness.api('POST', '/api/settings', { backend: 'openrouter' });
      let sender: { id: string };
      try {
        sender = await createSession('Ready to send a file', {}, team);
      } finally {
        await harness.api('POST', '/api/settings', { backend: 'copilot' });
      }
      await waitForAssistant(sender.id);
      const upload = async (name: string) => {
        const response = await fetch(`${harness.base}/api/attachments?session=${sender.id}`, {
          method: 'POST',
          headers: { authorization: `Bearer ${harness.token}`, 'content-type': 'image/png', 'x-filename': encodeURIComponent(name) },
          body: png,
        });
        expect(response.ok).toBe(true);
        return await response.json() as { id: string; number: number };
      };
      await upload('sent.png');
      await upload('kept-back.png');
      const target = await createSession('[slow] keep this Copilot turn running', {}, team);
      const body = `[inspect-prompt] see ⟦att:1⟧`;
      await harness.api('POST', `/api/sessions/${sender.id}/message`, { text: `[call message_session ${JSON.stringify({ session_id: target.id, text: body })}]` });
      const receipt = await harness.waitFor(async () => (await chat(sender.id)).items.find((item) => item.name === 'message_session' && item.resultText) ?? null);
      expect(receipt.resultText).toContain('private inbox');
      expect(receipt.resultText).toContain('Attachment #1 (sent.png) went with the message.');

      // Still waiting in the private inbox, the message already carries its file.
      const inbox = JSON.parse(fs.readFileSync(path.join(harness.dataDir, 'sessions', `${target.id}.meta.json`), 'utf8')) as { inbox: Array<{ text: string; attachments?: Array<{ name: string }> }> };
      expect(inbox.inbox.map((item) => ({ text: item.text, files: item.attachments?.map((file) => file.name) }))).toEqual([{ text: body, files: ['sent.png'] }]);

      const reply = await waitForItem(harness, target.id, (item) => item.kind === 'assistant' && !!item.text?.includes('PROMPT-IMAGES='), 60_000);
      expect(reply.text).toContain('PROMPT-IMAGES=1');
      expect(reply.text).toContain('⟦att:1⟧ · image #1 · sent.png');
      expect(reply.text).not.toContain('kept-back.png');
      const row = (await chat(target.id)).items.find((item) => item.kind === 'user' && item.text === body);
      expect(row?.attachments?.map((file) => file.name)).toEqual(['sent.png']);
    }, 90_000);

    it('recovers pending but not acknowledged messages without reopening a stopped turn', async () => {
      const first = await startEngine(await freePort());
      let restarted: Harness | undefined;
      try {
        const scope = (await first.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: first.workspace })).id;
        const create = (prompt: string) => first.api<{ id: string }>('POST', `/api/scopes/${scope}/sessions`, { prompt });
        const sender = await create('Stand by');
        await waitForItem(first, sender.id, (item) => item.kind === 'assistant');
        await first.api('POST', '/api/settings', { backend: 'copilot' });
        const target = await create('[slow] stop this turn later');
        const send = `[call message_session ${JSON.stringify({ session_id: target.id, text: 'New private message' })}]`;
        await first.api('POST', `/api/sessions/${sender.id}/message`, { text: send });
        await waitForItem(first, sender.id, (item) => item.name === 'message_session' && !!item.resultText?.includes('private inbox'));
        await first.api('POST', `/api/sessions/${target.id}/abort`, {});
        const index = path.join(first.dataDir, 'sessions', 'index.json');
        await first.waitFor(async () => {
          const raw = JSON.parse(fs.readFileSync(index, 'utf8')) as Array<{ id: string; state: string; stoppedBy?: string }>;
          return raw.find((item) => item.id === target.id && item.state === 'interrupted' && item.stoppedBy === 'user') ?? null;
        });
        await first.stop({ keep: true });

        const metaPath = path.join(first.dataDir, 'sessions', `${target.id}.meta.json`);
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as { queue: unknown[]; inbox: unknown[] };
        expect(meta.inbox).toEqual([expect.objectContaining({ text: 'New private message' })]);
        const createdAt = '2026-01-01T00:00:00Z';
        const legacy = { id: 'qm_old', createdAt, text: 'Legacy report', from: 'app', sender: { sessionId: sender.id, title: 'Other session' } };
        const userAction = { id: 'qm_app_action', createdAt, text: 'App action with no sender', from: 'app' };
        const acknowledged = { ...legacy, id: 'qm_done', text: 'Already delivered' };
        meta.queue = [legacy, userAction];
        meta.inbox.push(acknowledged);
        fs.writeFileSync(metaPath, JSON.stringify(meta));
        const timeline = path.join(first.dataDir, 'sessions', `${target.id}.timeline.jsonl`);
        fs.appendFileSync(timeline, `${JSON.stringify({ ...acknowledged, id: 'u_inbox_qm_done', kind: 'user', at: createdAt })}\n`);

        restarted = await startEngine(await freePort(), { dataDir: first.dataDir, workspace: first.workspace });
        const restored = restarted;
        const url = `/api/sessions/${target.id}`;
        expect(await restored.api('GET', `${url}/chat`)).toMatchObject({ queue: [userAction] });
        await expect(restored.api('PUT', `${url}/queue/${legacy.id}`, { text: 'Edited' })).rejects.toThrow(/404/);
        await expect(restored.api('POST', `${url}/queue/${legacy.id}/send`, {})).rejects.toThrow(/404/);
        const targetState = () => restored.api<{ sessions: Array<{ id: string; state: string; queued: number }> }>('GET', '/api/state')
          .then(({ sessions }) => sessions.find((item) => item.id === target.id));
        expect(await targetState()).toMatchObject({ state: 'interrupted', queued: 1 });
        await restored.api('POST', `${url}/message`, { text: 'Resume by the user' });
        await waitForItem(restored, target.id, (item) => item.kind === 'user' && item.text === userAction.text);
        const delivered = await restored.api<{ items: TimelineLike[]; queue: unknown[] }>('GET', `${url}/chat`);
        expect(delivered.items.filter((item) => item.kind === 'user').slice(1).map((item) => item.text))
          .toEqual([acknowledged.text, 'Resume by the user', legacy.text, 'New private message', userAction.text]);
        expect(delivered.queue).toEqual([]);
      } finally {
        await (restarted ?? first).stop();
      }
    }, 90_000);

    it('sets the Copilot context tier on creation and subsequent changes', async () => {
      const session = await createSession('[model] Report context.', { contextTier: 'long_context' });
      const assistant = await waitForAssistant(session.id);
      expect(assistant.text).toContain('context=long_context');
      const selected = await harness.api<{ contextTier: string; contextOptions: unknown[] }>('POST', `/api/sessions/${session.id}/config`, { contextTier: 'default' });
      expect(selected.contextTier).toBe('default');
      expect(selected.contextOptions).toHaveLength(2);
      await harness.api('POST', `/api/sessions/${session.id}/message`, { text: '[model] Report the smaller context.' });
      await waitForItem(harness, session.id, (item) => item.kind === 'assistant' && !!item.text?.includes('context=default'));
      await expect(harness.api('POST', `/api/sessions/${session.id}/config`, { contextTier: 'invalid' })).rejects.toThrow(/Unknown context/);
    }, 60_000);

    it('rewinds a Copilot session: the thread is cut and a fresh CLI conversation gets the chat up to there', async () => {
      const session = await createSession('Kept prompt of a Copilot rewind');
      await waitForAssistant(session.id);
      await harness.api('POST', `/api/sessions/${session.id}/message`, { text: '[recap] Dropped prompt of a Copilot rewind' });
      const first = await waitForItem(harness, session.id, (item) => item.kind === 'assistant' && (item.text ?? '').includes('recap='));
      expect(first.text).toContain('recap=false');
      const before = await copilotChat(session.id);
      const dropped = before.items.find((item) => item.kind === 'user' && item.text?.includes('Dropped prompt'))!;
      await harness.api('POST', `/api/sessions/${session.id}/rewind`, { itemId: dropped.id });
      const after = await copilotChat(session.id);
      expect(after.items.some((item) => item.text?.includes('Dropped prompt'))).toBe(false);
      expect(after.items.some((item) => item.text?.includes('Kept prompt'))).toBe(true);
      await harness.api('POST', `/api/sessions/${session.id}/message`, { text: '[recap] Edited prompt of a Copilot rewind' });
      const answer = await waitForItem(harness, session.id, (item) => item.kind === 'assistant' && (item.text ?? '').includes('recap=true'));
      expect(answer.text).toContain('rewound=true');
      expect(answer.text).toContain('kept=true');
      expect(answer.text).toContain('dropped=false');
      expect(answer.text).not.toContain(first.text!.match(/session=\S+/)![0]);
    }, 60_000);

    it('compacts a Copilot session on request, keeps the thread, and says so when there is nothing to compact', async () => {
      const session = await createSession('Something to compact');
      await waitForAssistant(session.id);
      await harness.waitFor(async () => (await state()).sessions.find((item) => item.id === session.id && item.state === 'idle') ?? null);
      const compacting = harness.api('POST', `/api/sessions/${session.id}/compact`, {});
      // A message sent meanwhile waits for the compaction and is answered after it.
      await harness.api('POST', `/api/sessions/${session.id}/message`, { text: 'Sent while compacting' });
      await compacting;
      await waitForItem(harness, session.id, (item) => item.kind === 'user' && item.text === 'Sent while compacting');
      await harness.waitFor(async () => (await copilotChat(session.id)).items.filter((item) => item.kind === 'assistant').length >= 2 || null);
      const data = await copilotChat(session.id);
      expect(data.items.filter((item) => item.kind === 'compaction')).toHaveLength(1);
      expect(data.items.some((item) => item.text?.includes('Compacted conversation'))).toBe(false);
      expect(data.items.some((item) => item.text?.includes('Something to compact'))).toBe(true);

      await harness.waitFor(async () => (await state()).sessions.find((item) => item.id === session.id && item.state === 'idle') ?? null);
      await harness.api('POST', `/api/sessions/${session.id}/compact`, {});
      await expect(harness.api('POST', `/api/sessions/${session.id}/compact`, {})).rejects.toThrow(/nothing more to compact/i);
      expect((await copilotChat(session.id)).items.filter((item) => item.kind === 'compaction')).toHaveLength(2);
    }, 60_000);

    it('gates a Copilot tool call with an approval card and continues after allowing it', async () => {
      // Allow reads: in Auto a plainly read-only command such as this `echo` runs with no card (ADR-0069).
      const session = await createSession('[tool] run the gated command', { approvals: 'safe' });
      const approval = await harness.waitFor(async () => {
        const data = await copilotChat(session.id);
        return data.approvals.find((item) => !item.decision) ?? null;
      });
      expect(approval.toolName).toBe('bash');
      expect(approval.title).toContain('echo fake-tool-output');
      await harness.api('POST', `/api/sessions/${session.id}/approval`, {
        approvalId: approval.id,
        decision: 'allow_once',
      });
      const tool = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.ok === true);
      expect(tool.resultText).toContain('fake tool output');
      await waitForItem(harness, session.id, (item) => item.kind === 'assistant' && (item.text ?? '').includes('Tool finished'));
    }, 60_000);

    it('marks a Copilot session as having read untrusted content once a CLI tool returned output', async () => {
      const session = await createSession('[tool] run the gated command', { approvals: 'all' });
      const marked = await harness.waitFor(async () => {
        const data = await state();
        return data.sessions.find((entry) => entry.id === session.id && (entry as { taintedBy?: string[] }).taintedBy?.length) ?? null;
      });
      expect((marked as { taintedBy?: string[] }).taintedBy?.[0]).toContain('bash');
    }, 60_000);

    it('lets a reviewer call howlness\'s own tools the CLI labels as edits', async () => {
      const session = await createSession('[own] rename yourself', { presetId: 'code-reviewer', approvals: 'all' });
      await waitForItem(harness, session.id, (item) => item.kind === 'assistant' && (item.text ?? '').includes('Own tool allowed'));
    }, 60_000);

    it('shows an image a Copilot tool returned in its card', async () => {
      const session = await createSession('[shot] take a screenshot');
      const tool = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.ok === true);
      expect(tool.resultText).toContain('captured the page');
      expect(tool.images).toHaveLength(1);
      expect(tool.images![0]!.name).toMatch(/\.png$/);
    }, 60_000);

    it('denies a Copilot tool call and reports the failure in the card', async () => {
      // Allow reads: in Auto a plainly read-only command such as this `echo` runs with no card (ADR-0069).
      const session = await createSession('[tool] run the gated command', { approvals: 'safe' });
      const approval = await harness.waitFor(async () => {
        const data = await copilotChat(session.id);
        return data.approvals.find((item) => !item.decision) ?? null;
      });
      await harness.api('POST', `/api/sessions/${session.id}/approval`, {
        approvalId: approval.id,
        decision: 'deny',
      });
      const tool = await waitForItem(harness, session.id, (item) => item.kind === 'tool' && item.ok === false);
      expect(tool.resultText).toContain('denied');
    }, 60_000);

    it('declares the Copilot ACP client as interactive during initialize', async () => {
      const session = await createSession('[caps] report capabilities');
      await waitForItem(harness, session.id, (item) => item.kind === 'assistant' && (item.text ?? '').includes('interactive=true'));
    }, 60_000);

    it('shows a Copilot elicitation as a question card and answers it', async () => {
      const session = await createSession('[ask] pick a colour');
      const question = await harness.waitFor(async () => {
        const data = await copilotChat(session.id);
        return data.questions.find((item) => !item.answeredAt) ?? null;
      });
      expect(question.choices.map((choice) => choice.label)).toEqual(['red', 'blue']);
      await harness.api('POST', `/api/sessions/${session.id}/answer`, {
        questionId: question.id,
        answer: 'red',
      });
      await waitForItem(harness, session.id, (item) => item.kind === 'assistant' && (item.text ?? '').includes('Picked red'));
    }, 60_000);

    it('asks each field of a Copilot form as its own question and returns each answer in its field', async () => {
      const session = await createSession('[ask-multi] pick platforms');
      const asked = await harness.waitFor(async () => {
        const data = await copilotChat(session.id);
        const open = data.questions.filter((item) => !item.answeredAt);
        return open.length === 2 ? open : null;
      });
      const [platforms, note] = asked;
      expect(platforms!.question).toBe('Platforms');
      expect(platforms!.context).toBe('Which platforms should be included?\n\nWhere it should run.');
      expect(platforms!.multiple).toBe(true);
      expect(platforms!.recommended).toBeNull();
      expect(platforms!.choices.map((choice) => choice.label)).toEqual(['Web app', 'Desktop app']);
      expect(note!.question).toBe('Anything else?');
      expect(note!.batchId).toBe(platforms!.batchId);
      await harness.api('POST', `/api/sessions/${session.id}/questions/answers`, {
        submit: true,
        answers: [
          { questionId: platforms!.id, answer: '- Web app\n- Desktop app' },
          { questionId: note!.id, answer: 'Include tablet too' },
        ],
      });
      await waitForItem(harness, session.id, (item) => (
        item.kind === 'assistant' && (item.text ?? '').includes('Picked web, desktop — Include tablet too')
      ));
    }, 60_000);

    it('stops a running Copilot turn into a cancelled message', async () => {
      const session = await createSession('[slow] wait for me');
      await harness.waitFor(async () => {
        const current = await state();
        return current.sessions.find((item) => item.id === session.id)?.state === 'running' ? true : null;
      });
      await harness.api('POST', `/api/sessions/${session.id}/abort`);
      const cancelled = await waitForItem(harness, session.id, (item) => item.kind === 'cancelled');
      expect(cancelled.text).toContain('[slow]');
      const current = await state();
      expect(current.sessions.find((item) => item.id === session.id)?.state).toBe('interrupted');
    }, 60_000);

    it('interrupts once and continues with priority and side-effect guidance in the same session', async () => {
      const session = await createSession('[slow] prepare the report');
      const text = '[inspect-prompt] Only check the totals';
      await harness.api('POST', `/api/sessions/${session.id}/message`, { text, mode: 'interrupt' });
      const reply = await waitForItem(harness, session.id, item => item.kind === 'assistant' && !!item.text?.includes('PROMPT-END'));
      expect(reply.text).toContain('prepare the report');
      expect(reply.text).toContain('side effects');
      expect(reply.text).toContain('priority');
      expect(reply.text).toContain(text);
      const chat = await copilotChat(session.id);
      expect(chat.items.filter(i => i.kind === 'user' && i.text === text)).toHaveLength(1);
      expect(chat.items.filter(i => i.kind === 'cancelled')).toHaveLength(1);
    }, 60_000);

    it('queues a message while a Copilot turn runs, then drains it', async () => {
      const session = await createSession('[slow] first');
      await harness.waitFor(async () => {
        const current = await state();
        return current.sessions.find((item) => item.id === session.id)?.state === 'running' ? true : null;
      });
      const queued = await harness.api<{ queued: boolean; item?: { text: string } }>(
        'POST',
        `/api/sessions/${session.id}/message`,
        { text: 'the queued question' },
      );
      expect(queued.queued).toBe(true);
      expect(queued.item?.text).toBe('the queued question');
      const before = await copilotChat(session.id);
      expect(before.items.some((item) => item.kind === 'user' && item.text === 'the queued question')).toBe(false);
      // The slow turn finishes on its own, then the queued message runs next.
      await waitForItem(harness, session.id, (item) => item.kind === 'user' && item.text === 'the queued question', 30_000);
      await harness.waitFor(async () => {
        const data = await copilotChat(session.id);
        return data.items.some((item) => item.kind === 'user' && item.text === 'the queued question') ? true : null;
      });
    }, 60_000);

    it('changes the Copilot model for the session', async () => {
      const session = await createSession('Hello with a model.');
      await waitForAssistant(session.id);
      const summary = await harness.api<{ model: string | null }>('POST', `/api/sessions/${session.id}/config`, {
        model: 'copilot/fake-think',
      });
      expect(summary.model).toBe('copilot/fake-think');
      await harness.api('POST', `/api/sessions/${session.id}/message`, { text: '[model] which model is this?' });
      await waitForItem(harness, session.id, (item) => item.kind === 'assistant' && (item.text ?? '').includes('model=fake-think'));
    }, 60_000);

    it('restores OpenRouter sessions after the Copilot backend is switched away', async () => {
      await harness.api('POST', '/api/settings', { backend: 'openrouter' });
      const restored = await harness.waitFor(async () => {
        const current = await state();
        return current.backend === 'openrouter' ? current : null;
      });
      expect(restored.settings.backend).toBe('openrouter');
      const session = await createSession('Say hello in the mock provider.');
      const assistant = await waitForAssistant(session.id);
      expect(assistant.text).toContain('mock provider');
    }, 60_000);
  });
});
