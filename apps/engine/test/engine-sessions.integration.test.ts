import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { waitForItem, type TimelineLike } from './helpers/engine.js';
import { chat, createScope, createSession, createWorkspaceMaster, harness, imageBlocksGiven, type QueueResult, scopeId, token, useEngine, waitForAssistant, waitForQuestion } from './helpers/engine-chat.js';

/** Sessions that start or lead other sessions, plus worktrees, skills, MCP servers and stored secrets. */
describe('sessions, sub-agents and the library (mock provider)', () => {
  useEngine();

  it('lets a browser preflight an attachment upload', async () => {
    const preflight = await fetch(`${harness.base}/api/attachments`, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://127.0.0.1:1420',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type,x-filename',
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-headers')).toContain('x-filename');
  });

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
    // The child exists before the parent records its card, so wait for the card.
    const items = await harness.waitFor(async () => {
      const found = (await chat(session.id)).items;
      return found.some((item) => item.kind === 'subagent') ? found : null;
    }, 15_000);
    expect(items.some((item) => item.kind === 'subagent')).toBe(true);
  }, 90_000);

  it('lets a Workspace Master start a session in its scope', async () => {
    const workspaceMaster = await createWorkspaceMaster('[orch] start the work', await createScope('workspace-master-starts'));
    const child = await harness.waitFor(async () => {
      const state = await harness.api<{ sessions: Array<{ id: string; launchedBy?: string | null }> }>('GET', '/api/state');
      return state.sessions.find((item) => item.launchedBy === workspaceMaster.id) ?? null;
    }, 45_000);
    expect(child.launchedBy).toBe(workspaceMaster.id);
  }, 90_000);

  it('starts a session launched by another session through the scopes sessions route, and refuses a bad launcher', async () => {
    const scope = await createScope('route-launched-by');
    const workspaceMaster = await createWorkspaceMaster('wait for the next step', scope);
    const summary = await harness.api<{ id: string; kind: string; presetId?: string; launchedBy?: string | null }>(
      'POST', `/api/scopes/${scope}/sessions`, { prompt: 'Do the next step', launchedBy: workspaceMaster.id });
    expect(summary).toMatchObject({ kind: 'work', launchedBy: workspaceMaster.id });
    // Without a presetId the engine starts a worker on its default preset, never the launcher's Workspace Master one.
    expect(summary.presetId).not.toBe('workspace-master');
    const user = await waitForItem(harness, summary.id, (item) => item.kind === 'user');
    expect(user).toMatchObject({ from: 'workspace-master', text: 'Do the next step' });
    // The launcher must be an existing session of this workspace, and cannot be the new session itself.
    await expect(harness.api('POST', `/api/scopes/${scope}/sessions`, { prompt: 'x', launchedBy: 'no-such-session' })).rejects.toThrow(/400.*no session/);
    const otherMaster = await createWorkspaceMaster('wait', await createScope('route-launched-by-other'));
    await expect(harness.api('POST', `/api/scopes/${scope}/sessions`, { prompt: 'x', launchedBy: otherMaster.id })).rejects.toThrow(/400.*same workspace/);
    await expect(harness.api('POST', `/api/scopes/${scope}/sessions`, { prompt: 'x', sessionId: '11111111-1111-4111-8111-111111111111', launchedBy: '11111111-1111-4111-8111-111111111111' })).rejects.toThrow(/400.*itself/);
    await expect(harness.api('POST', `/api/scopes/${scope}/sessions`, { prompt: 'x', launchedBy: 7 })).rejects.toThrow(/400.*session/);
  }, 90_000);

  it('keeps a session attached to the Workspace Master that launched it after it is stopped and resumed', async () => {
    type Summary = { id: string; state: string; launchedBy?: string | null; messagedBy?: string | null; parentId?: string | null; archivedAt?: string | null; kind: string };
    const workspaceMaster = await createWorkspaceMaster('[orch] start the work', await createScope('workspace-master-stop-keeps'));
    const summaryOf = async (id: string) => (await harness.api<{ sessions: Summary[] }>('GET', '/api/state')).sessions.find((item) => item.id === id);
    const child = await harness.waitFor(async () => {
      const state = await harness.api<{ sessions: Summary[] }>('GET', '/api/state');
      return state.sessions.find((item) => item.launchedBy === workspaceMaster.id) ?? null;
    }, 45_000);
    // Give the child a turn that is still going, then stop it the way the Stop button does.
    await harness.api('POST', `/api/sessions/${child.id}/message`, { text: '[slow] keep working until I am stopped' });
    await harness.waitFor(async () => ((await summaryOf(child.id))?.state === 'running' ? true : null));
    await harness.api('POST', `/api/sessions/${child.id}/abort`, {});
    await harness.waitFor(async () => ((await summaryOf(child.id))?.state !== 'running' ? true : null));
    const stopped = await summaryOf(child.id);
    expect(stopped?.launchedBy).toBe(workspaceMaster.id);
    expect(stopped?.archivedAt ?? null).toBeNull();
    expect(stopped?.parentId ?? null).toBeNull();
    expect(stopped?.kind).not.toBe('temporary');

    await harness.api('POST', `/api/sessions/${child.id}/message`, { text: 'Continue from where you stopped.' });
    await harness.waitFor(async () => ((await summaryOf(child.id))?.state === 'running' ? true : null)).catch(() => null);
    expect((await summaryOf(child.id))?.launchedBy).toBe(workspaceMaster.id);
  }, 120_000);

  it('gives a Workspace Master and a Change Master no emoji and no way to set one', async () => {
    type Summary = { id: string; kind: string; emoji?: string | null };
    const workspaceMaster = await createWorkspaceMaster('[emoji] pick a face', await createScope('workspace-master-no-emoji'));
    await waitForItem(harness, workspaceMaster.id, (item) => item.kind === 'assistant');
    const summary = (await harness.api<{ sessions: Summary[] }>('GET', '/api/state')).sessions.find((item) => item.id === workspaceMaster.id);
    expect(summary?.kind).toBe('workspace-master');
    expect(summary?.emoji ?? null).toBeNull();
    const tools = (await chat(workspaceMaster.id)).items.filter((item) => item.kind === 'tool' && item.name === 'set_session_emoji');
    expect(tools.every((item) => item.kind === 'tool' && item.ok === false)).toBe(true);
  }, 90_000);

  it('keeps one Workspace Master per workspace that can never be archived or deleted, and clears its history in place', async () => {
    const scope = await createScope('workspace-master-kept');
    const sessionsOf = async () => (await harness.api<{ sessions: Array<{ id: string; scopeId: string; kind: string; state: string; requestAt?: string | null }> }>('GET', '/api/state')).sessions
      .filter((item) => item.scopeId === scope && item.kind === 'workspace-master');
    expect(await sessionsOf()).toEqual([]);

    const [first, second] = await Promise.all([
      harness.api<{ session: { id: string; title: string; kind: string }; created: boolean }>('POST', `/api/scopes/${scope}/workspace-master`, {}),
      harness.api<{ session: { id: string }; created: boolean }>('POST', `/api/scopes/${scope}/workspace-master`, {}),
    ]);
    expect(first.session).toMatchObject({ title: 'Workspace Master', kind: 'workspace-master' });
    expect(second.session.id).toBe(first.session.id);
    expect([first.created, second.created].sort()).toEqual([false, true]);
    expect(await sessionsOf()).toHaveLength(1);

    await expect(harness.api('POST', `/api/scopes/${scope}/sessions`, { prompt: 'Another one', kind: 'workspace-master' })).rejects.toThrow(/exactly one/);
    await expect(harness.api('POST', `/api/sessions/${first.session.id}/archive`, { archived: true })).rejects.toThrow(/always kept/);
    await expect(harness.api('DELETE', `/api/sessions/${first.session.id}`)).rejects.toThrow(/always kept/);
    expect(await sessionsOf()).toHaveLength(1);
    await expect(harness.api('POST', `/api/sessions/${first.session.id}/rename`, { title: 'Mine' })).rejects.toThrow(/no name/);

    // Delete history on a lead clears it in place: the same session stays in the rail, empty.
    const cleared = await harness.api<{ session: { id: string } }>('POST', `/api/sessions/${first.session.id}/clear-history`, {});
    expect(cleared.session.id).toBe(first.session.id);
    const kept = await sessionsOf();
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ id: first.session.id, state: 'idle' });
    expect(kept[0]!.requestAt ?? null).toBeNull();
    expect((await harness.api<{ items: unknown[] }>('GET', `/api/sessions/${first.session.id}/chat`)).items).toEqual([]);
    const reopened = await harness.api<{ session: { id: string }; created: boolean }>('POST', `/api/scopes/${scope}/workspace-master`, {});
    expect(reopened.created).toBe(false);
    expect(reopened.session.id).toBe(first.session.id);
  }, 60_000);

  it('lets an ordinary session start a session of its own', async () => {
    const parent = await createSession('[orch] delegate the follow-up work');
    const child = await harness.waitFor(async () => {
      const state = await harness.api<{ sessions: Array<{ id: string; launchedBy?: string | null }> }>('GET', '/api/state');
      return state.sessions.find((item) => item.launchedBy === parent.id) ?? null;
    }, 45_000);
    expect(child.launchedBy).toBe(parent.id);
  }, 90_000);

  it('lets any session message another, wait for its answer, read it and hear its report, with a structured sender', async () => {
    type Summary = { id: string; lastResult?: string | null; state: string };
    const sessions = async () => (await harness.api<{ sessions: Summary[] }>('GET', '/api/state')).sessions;
    const call = (tool: string, args: Record<string, unknown>) => `[call ${tool} ${JSON.stringify(args)}]`;
    const helper = await createSession('Look around', { title: 'Helper' });
    await harness.waitFor(async () => ((await sessions()).find((item) => item.id === helper.id)?.lastResult ? true : null), 45_000);

    // An ordinary session (not a Workspace Master) messages it by its copied link, waits for it, then reads its transcript.
    const asker = await createSession([
      'Ask the helper.',
      call('message_session', { session_id: `howlness://session/${helper.id}`, text: 'Summarise the folder please', notify_me: true }),
      call('configure_session', { session_id: helper.id, effort: 'nonsense' }),
      // Settings changes come before the first outside text is read: after it, a change asks the user.
      call('wait_for_session', { session_id: helper.id, until: 'idle', timeout_seconds: 60 }),
      call('read_session', { session_id: helper.id, part: 'transcript', limit: 4 }),
    ].join(' '), { title: 'Asker' });

    const tools = await harness.waitFor(async () => {
      const found = (await chat(asker.id)).items.filter((item) => item.kind === 'tool' && item.resultText !== undefined);
      return found.length >= 5 ? found.slice(0, 5) : null;
    }, 90_000);
    expect(tools.map((item) => item.name)).toEqual(['message_session', 'configure_session', 'wait_for_session', 'read_session', 'suggest_next_steps']);
    expect(tools[0]!.resultText).toMatch(/^Message sent\. When that session ends the turn that handles your message/);
    // Other sessions' text arrives in the untrusted-data envelope.
    const unwrap = (text: string | undefined) => (text ?? '').replace(/^<<<UNTRUSTED-DATA[^\n]*\n/, '').replace(/\n<<<END-UNTRUSTED-DATA[^\n]*$/, '');
    expect(unwrap(tools[2]!.resultText)).toMatch(new RegExp(`^Session "Helper" \\(${helper.id}\\) is idle\\. State: idle\\.\\nBlocked \\d+s of this turn; nothing else could run meanwhile\\.\\nIts last message:\\n> You said:`));
    expect(unwrap(tools[3]!.resultText)).toMatch(/session "Asker" \(\S+\): Summarise the folder please/);
    expect(tools[1]!.resultText).toMatch(/^Could not change that session: unknown effort "nonsense"; efforts: off, minimal/);

    // The helper shows who wrote the message, as structured data rather than text.
    const received = (await chat(helper.id)).items.find((item) => item.kind === 'user' && item.from === 'session');
    expect(received?.sender).toMatchObject({ sessionId: asker.id, title: 'Asker' });
    expect(received?.text).toBe('Summarise the folder please');

    // notify_me: the helper's turn end reaches the asker as an app report about the helper (the asker's own
    // plan nudge, if any, is an app message too and carries no sender).
    const report = await waitForItem(harness, asker.id, (item) => item.kind === 'user' && item.from === 'app' && !!item.sender);
    expect(report.sender).toMatchObject({ sessionId: helper.id, title: 'Helper' });
    expect(report.text).toMatch(/^howlness: The session "Helper"/);
  }, 150_000);

  it('asks the session that started it when a launched session needs a decision', async () => {
    const parent = await createSession(`[call start_session ${JSON.stringify({ prompt: '[ask-parent] Pick the approach for the child work', title: 'Asking child' })}]`, { title: 'Launcher' });
    const child = await harness.waitFor(async () => {
      const state = await harness.api<{ sessions: Array<{ id: string; launchedBy?: string | null }> }>('GET', '/api/state');
      return state.sessions.find((item) => item.launchedBy === parent.id) ?? null;
    }, 45_000);

    // The question is the parent's: it hears one from the child, answers it with answer_question, and the child reads that as its tool result.
    const answered = await harness.waitFor(async () => {
      const data = await chat(child.id);
      return data.questions.find((item) => item.answeredAt) ?? null;
    }, 90_000);
    expect(answered.askedOf).toMatchObject({ sessionId: parent.id, title: 'Launcher' });
    expect(answered.answeredBy).toMatchObject({ sessionId: parent.id, title: 'Launcher' });
    expect(answered.answer).toBe('Use the focused approach (the mock parent decided)');

    const tool = await waitForItem(harness, child.id, (item) => item.kind === 'tool' && item.name === 'ask_user' && item.resultText !== undefined);
    expect(tool.resultText).toContain(`The session "Launcher" (\`${parent.id}\`), which started this session, answered: Use the focused approach`);
    const asked = (await chat(parent.id)).items.find((item) => item.kind === 'user' && item.from === 'app' && item.sender?.sessionId === child.id);
    expect(asked?.sender).toMatchObject({ sessionId: child.id });
    expect(asked?.text).toContain('asks you to decide');
    const answeredTool = await waitForItem(harness, parent.id, (item) => item.kind === 'tool' && item.name === 'answer_question' && item.resultText !== undefined);
    expect(answeredTool.resultText).toMatch(/^Answered "Asking child"/);
  }, 180_000);

  it('asks the user when a foreground sub-agent\'s parent is blocked waiting for it', async () => {
    const parent = await createSession(`Delegate. [call task ${JSON.stringify({ task: '[ask-parent] Pick one', name: 'Scout', preset: 'developer' })}]`, { title: 'Parent' });
    const child = await harness.waitFor(async () => {
      const state = await harness.api<{ sessions: Array<{ id: string; parentId?: string | null }> }>('GET', '/api/state');
      return state.sessions.find((item) => item.parentId === parent.id) ?? null;
    }, 45_000);
    const question = await harness.waitFor(async () => {
      const data = await chat(child.id);
      return data.questions.find((item) => !item.answeredAt && !item.dismissedAt) ?? null;
    }, 45_000);
    // Its parent waits inside the task call, so only the user can answer it.
    expect(question.askedOf ?? null).toBeNull();
    await harness.api('POST', `/api/sessions/${child.id}/answer`, { questionId: question.id, answer: 'The user decided' });
    const tool = await waitForItem(harness, child.id, (item) => item.kind === 'tool' && item.name === 'ask_user' && item.resultText !== undefined);
    expect(tool.resultText).toMatch(/^The user answered: The user decided/);
    const finished = await waitForItem(harness, parent.id, (item) => item.kind === 'tool' && item.name === 'task' && item.resultText !== undefined, 90_000);
    expect(finished.resultText).toBeTruthy();
  }, 180_000);

  it('runs a sub-agent in the background on the model the task names, and reports it back', async () => {
    const parent = await createSession(`Delegate. [call task ${JSON.stringify({ task: 'Explore the folder', name: 'Scout', model: 'mock/mock-alt', effort: 'low', background: true })}]`, { title: 'Parent' });
    const started = await waitForItem(harness, parent.id, (item) => item.kind === 'tool' && item.name === 'task' && item.resultText !== undefined);
    expect(started.resultText).toMatch(/^Sub-agent \S+ started in the background/);
    const child = await harness.waitFor(async () => {
      const state = await harness.api<{ sessions: Array<{ id: string; parentId?: string | null; model?: string | null; thinking?: string | null }> }>('GET', '/api/state');
      return state.sessions.find((item) => item.parentId === parent.id) ?? null;
    }, 45_000);
    expect(child.model).toBe('mock/mock-alt');
    expect(child.thinking).toBe('low');
    const report = await waitForItem(harness, parent.id, (item) => item.kind === 'user' && item.from === 'app');
    expect(report.sender?.sessionId).toBe(child.id);
    await harness.waitFor(async () => ((await chat(parent.id)).items.some((item) => item.kind === 'subagent' && (item as { state?: string }).state === 'done') ? true : null), 30_000);
  }, 150_000);

  it('shows what a sub-agent says about its task, and never calls an unreported turn complete', async () => {
    type SubagentRow = { kind: 'subagent'; state: string; outcome?: string | null; reason?: string };
    const subagentRow = async (sessionId: string) => (await chat(sessionId)).items.find((item) => item.kind === 'subagent' && (item as SubagentRow).state !== 'running') as SubagentRow | undefined;
    const blockedTask = `[call report_outcome ${JSON.stringify({ status: 'blocked', reason: 'no web_search tool' })}] Search the web for the news`;
    const blocked = await createSession(`Delegate. [call task ${JSON.stringify({ task: blockedTask, name: 'Scout' })}]`, { title: 'Blocked parent' });
    await harness.waitFor(async () => ((await subagentRow(blocked.id)) ? true : null), 90_000);
    // The turn ended on its own, so the card is "done" for the engine; what the sub-agent reported is what it shows.
    expect(await subagentRow(blocked.id)).toMatchObject({ state: 'done', outcome: 'blocked', reason: 'no web_search tool' });
    const told = await waitForItem(harness, blocked.id, (item) => item.kind === 'tool' && item.name === 'task' && item.resultText !== undefined);
    expect(told.resultText).toMatch(/^\[blocked: no web_search tool\]/);

    const silent = await createSession(`Delegate. [call task ${JSON.stringify({ task: 'Explore the folder', name: 'Scout' })}]`, { title: 'Silent parent' });
    await harness.waitFor(async () => ((await subagentRow(silent.id)) ? true : null), 90_000);
    expect((await subagentRow(silent.id))?.outcome ?? null).toBeNull();
  }, 240_000);

  it('holds a Workspace Master to the legacy tool\'s limits and tells it when the sessions it started or messaged finish', async () => {
    type Summary = { id: string; title: string; launchedBy?: string | null; messagedBy?: string | null; lastResult?: string | null; hasQuestions?: boolean; requestAt?: string | null };
    const sessions = async () => (await harness.api<{ sessions: Summary[] }>('GET', '/api/state')).sessions;
    const call = (tool: string, args: Record<string, unknown>) => `[call ${tool} ${JSON.stringify(args)}]`;
    // One session waits for the user's answer, one is idle.
    const team = await createScope('workspace-master-limits');
    const waiting = await createSession('[ask] pick one', { title: 'Needs an answer' }, team);
    await harness.waitFor(async () => ((await sessions()).find((item) => item.id === waiting.id)?.hasQuestions ? true : null), 45_000);
    const idle = await createSession('Look around', { title: 'Idle helper' }, team);
    await waitForItem(harness, idle.id, (item) => item.kind === 'assistant');
    await harness.waitFor(async () => ((await sessions()).find((item) => item.id === idle.id)?.lastResult ? true : null), 30_000);

    const workspaceMaster = await createWorkspaceMaster([
      'Coordinate.',
      call('message_session', { session_id: waiting.id, text: 'Use the focused change.' }),
      call('message_session', { session_id: idle.id, text: 'Summarise the folder please [slow]' }),
      call('message_session', { session_id: idle.id, text: 'And one more thing' }),
      call('start_session', { prompt: 'Write the release notes', title: 'Release notes' }),
      call('start_session', { prompt: 'Write the changelog', title: 'Changelog' }),
    ].join(' '), team);

    const coordinationTools = (items: TimelineLike[]) => items
      .filter((item) => item.kind === 'tool' && (item.name === 'message_session' || item.name === 'start_session') && item.resultText !== undefined);
    const texts = (await harness.waitFor(async () => {
      const found = coordinationTools((await chat(workspaceMaster.id)).items);
      return found.length >= 5 ? found : null;
    }, 90_000)).map((item) => item.resultText ?? '');
    expect(texts[0]).toBe('Could not message that session: that session waits for the user\'s answer to "Which approach should I take for the change?". '
      + 'Only the user answers it: tell them to answer it in that session. Do not retry it blindly: tell the user, or fix what this says.');
    expect(texts[1]).toMatch(/^Message sent\. When that session finishes/);
    expect(texts[2]).toMatch(/^(?:Steered:|Received in the target session's private inbox|Message sent\.)/);
    expect(texts[3]).toMatch(/^Started session \S+\. It works on its own\. End your turn now/);
    expect(texts[4]).toBe('Not started: A session was already started in this turn, so this one was not. Start one session per turn: end your turn now '
      + 'without calling any other tool, and start the next one when the result of the first arrives.');

    const list = await sessions();
    expect(list.filter((item) => item.launchedBy === workspaceMaster.id).map((item) => item.title)).toEqual(['Release notes']);
    expect(list.find((item) => item.id === idle.id)?.messagedBy).toBe(workspaceMaster.id);
    expect(list.find((item) => item.id === workspaceMaster.id)?.requestAt).toBeTruthy();

    // Both the started and the messaged session report back, from the app.
    const started = list.find((item) => item.launchedBy === workspaceMaster.id)!;
    const fromStarted = await waitForItem(harness, workspaceMaster.id, (item) => item.kind === 'user'
      && (item.text ?? '').startsWith(`howlness: The session "Release notes" (\`${started.id}\`) finished its turn.`), 90_000);
    expect((fromStarted as TimelineLike & { from?: string }).from).toBe('app');
    expect(fromStarted.text).toContain('Its last message:\n> You said: “Write the release notes”');
    await waitForItem(harness, workspaceMaster.id, (item) => item.kind === 'user'
      && (item.text ?? '').startsWith(`howlness: The session "Idle helper" (\`${idle.id}\`) finished its turn.`), 90_000);
    const done = await harness.waitFor(async () => (await sessions()).find((item) => item.id === started.id && item.lastResult) ?? null, 30_000);
    expect(done.lastResult).toMatch(/^You said: “Write the release notes”/);
  }, 240_000);

  it('sends the files a delegation points at with start_session and message_session, and nothing else', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const upload = async (name: string, session: string) => {
      const response = await fetch(`${harness.base}/api/attachments?session=${session}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${harness.token}`, 'content-type': 'image/png', 'x-filename': encodeURIComponent(name) },
        body: png,
      });
      expect(response.ok).toBe(true);
      return await response.json() as { id: string; name: string; number: number };
    };
    const call = (tool: string, args: Record<string, unknown>) => `[call ${tool} ${JSON.stringify(args)}]`;
    const team = await createScope('forwarded-attachments');
    const master = await createWorkspaceMaster('Coordinate.', team);
    await waitForAssistant(master.id);
    // Three files the user gave the Workspace Master; only the ones a delegation names may leave it.
    const [one, two, three] = [await upload('one.png', master.id), await upload('two.png', master.id), await upload('three.png', master.id)];
    expect([one.number, two.number, three.number]).toEqual([1, 2, 3]);
    const toolResult = async (name: string, count: number) => (await harness.waitFor(async () => {
      const found = (await chat(master.id)).items.filter((item) => item.kind === 'tool' && item.name === name && item.resultText !== undefined);
      return found.length >= count ? found : null;
    }, 90_000))[count - 1]!.resultText ?? '';
    const promptOf = async (sessionId: string, marker: string) => (await harness.waitFor(async () => {
      const data = await chat(sessionId);
      return data.items.find((item) => item.kind === 'assistant' && item.text?.includes('PROMPT-END') && item.text.includes(marker)) ?? null;
    }, 90_000)).text!;
    const before = imageBlocksGiven();

    // start_session: #2 twice, #3 under a number the sender never had, #9 that does not exist. The child gets one file.
    await harness.api('POST', `/api/sessions/${master.id}/message`, {
      text: call('start_session', { prompt: `[echo] launch look at ⟦att:2⟧ and again ⟦att:2⟧, not ⟦att:9⟧`, title: 'Launched with a file' }),
    });
    const started = await toolResult('start_session', 1);
    expect(started).toContain('Attachment #2 (two.png) went with the message.');
    expect(started).toContain('Attachment #9 was not sent: the sending session has no such attachment.');
    const child = await harness.waitFor(async () => {
      const { sessions } = await harness.api<{ sessions: Array<{ id: string; launchedBy?: string | null }> }>('GET', '/api/state');
      return sessions.find((item) => item.launchedBy === master.id) ?? null;
    });
    const childPrompt = await promptOf(child.id, 'launch look');
    expect(childPrompt).toContain('- ⟦att:2⟧ · image #2 · two.png · image/png');
    expect(childPrompt).not.toContain('one.png');
    expect(childPrompt).not.toContain('three.png');
    expect(childPrompt).toContain('[attachment #9 was not sent: the sending session has no such attachment]');
    expect(childPrompt).not.toContain('⟦att:9⟧');
    const childRow = (await chat(child.id)).items.find((item) => item.kind === 'user' && item.text?.includes('launch look'));
    expect(childRow?.attachments?.map((item) => `${item.number}:${item.name}`)).toEqual(['2:two.png']);
    // The picture itself reached the model, once.
    expect(imageBlocksGiven() - before).toBe(1);

    // message_session: the receiver already holds a different file as #1, so the sent #1 takes the next number and its token follows.
    const idle = await createSession('Look around', { title: 'Receiver' }, team);
    await waitForAssistant(idle.id);
    const own = await upload('own.png', idle.id);
    expect(own.number).toBe(1);
    await harness.api('POST', `/api/sessions/${master.id}/message`, {
      text: call('message_session', { session_id: idle.id, text: `[echo] steer: compare ⟦att:1⟧ with ⟦att:1⟧` }),
    });
    const messaged = await toolResult('message_session', 1);
    expect(messaged).toContain('Attachment #1 (one.png) went with the message.');
    const idlePrompt = await promptOf(idle.id, 'steer: compare');
    expect(idlePrompt).toContain('steer: compare ⟦att:2⟧ with ⟦att:2⟧');
    expect(idlePrompt).toContain('- ⟦att:2⟧ · image #2 · one.png · image/png');
    expect(idlePrompt).not.toContain('three.png');
    const idleRow = (await chat(idle.id)).items.find((item) => item.kind === 'user' && item.text?.includes('steer: compare'));
    expect(idleRow?.attachments?.map((item) => `${item.number}:${item.name}`)).toEqual(['2:one.png']);
    expect(idleRow?.sender?.sessionId).toBe(master.id);
  }, 240_000);

  it('gives a sub-agent the files its task names, at most eight, and says which did not go', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const parent = await createSession('Hello there', { title: 'Delegating parent' });
    await waitForAssistant(parent.id);
    for (let index = 1; index <= 10; index += 1) {
      const response = await fetch(`${harness.base}/api/attachments?session=${parent.id}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${harness.token}`, 'content-type': 'image/png', 'x-filename': `pic-${index}.png` },
        body: png,
      });
      expect((await response.json() as { number: number }).number).toBe(index);
    }
    const before = imageBlocksGiven();
    const refs = Array.from({ length: 10 }, (_, index) => `⟦att:${index + 1}⟧`).join(' ');
    await harness.api('POST', `/api/sessions/${parent.id}/message`, { text: `[call task ${JSON.stringify({ task: `[echo] sub-agent check ${refs}`, name: 'Looker' })}]` });
    const tool = await waitForItem(harness, parent.id, (item) => item.kind === 'tool' && item.name === 'task' && item.resultText !== undefined, 90_000);
    expect(tool.resultText).toContain('Attachment #8 (pic-8.png) went with the message.');
    expect(tool.resultText).toContain('Attachment #9 was not sent: at most 8 files go with one message.');
    expect(tool.resultText).toContain('Attachment #10 was not sent: at most 8 files go with one message.');
    const child = await harness.waitFor(async () => {
      const { sessions } = await harness.api<{ sessions: Array<{ id: string; parentId?: string | null }> }>('GET', '/api/state');
      return sessions.find((item) => item.parentId === parent.id) ?? null;
    });
    const row = await waitForItem(harness, child.id, (item) => item.kind === 'user' && !!item.text?.includes('sub-agent check'));
    expect(row.attachments?.map((item) => item.name)).toEqual(Array.from({ length: 8 }, (_, index) => `pic-${index + 1}.png`));
    expect(row.text).toContain('[attachment #9 was not sent: at most 8 files go with one message]');
    await harness.waitFor(async () => (imageBlocksGiven() - before >= 8 ? true : null), 60_000);
    expect(imageBlocksGiven() - before).toBe(8);
  }, 120_000);

  it('keeps completion and failure reports out of a waiting lead’s human queue', async () => {
    const team = await createScope('report-inbox');
    const title = 'Report probe';
    const lead = await createWorkspaceMaster(`[call start_session ${JSON.stringify({ prompt: '[ask] Wait for the user', title })}]`, team);
    const child = await harness.waitFor(async () => {
      const { sessions } = await harness.api<{ sessions: Array<{ id: string; launchedBy?: string }> }>('GET', '/api/state');
      return sessions.find((item) => item.launchedBy === lead.id) ?? null;
    });
    const childQuestion = await waitForQuestion(child.id);
    await waitForAssistant(lead.id);
    const leadUrl = `/api/sessions/${lead.id}`;
    const childUrl = `/api/sessions/${child.id}`;
    await harness.api('POST', `${leadUrl}/message`, { text: '[ask] Lead waits for a real answer' });
    const leadQuestion = await waitForQuestion(lead.id);
    expect(await harness.api<QueueResult>('POST', `${leadUrl}/message`, { text: 'Human queued prompt' })).toMatchObject({ queued: true });

    await harness.api('POST', `${childUrl}/answer`, { questionId: childQuestion.id, answer: 'The focused change' });
    const pendingReports = async (count: number) => harness.waitFor(async () => {
      const raw = JSON.parse(fs.readFileSync(path.join(harness.dataDir, 'sessions', `${lead.id}.meta.json`), 'utf8')) as { inbox?: Array<{ text: string }> };
      return (raw.inbox?.length ?? 0) >= count ? raw.inbox : null;
    });
    await pendingReports(1);
    await harness.api('POST', `${childUrl}/message`, { text: '[fail] Report this provider failure' });
    const pending = await pendingReports(2);
    expect(pending.map(({ text }) => text)).toEqual([
      expect.stringContaining('finished its turn'),
      expect.stringContaining('failed'),
    ]);
    const waiting = await chat(lead.id);
    expect(waiting.queue.map((item) => item.text)).toEqual(['Human queued prompt']);
    expect(waiting.questions.find((question) => question.id === leadQuestion.id)?.answeredAt).toBeFalsy();
    expect(waiting.items.filter((item) => item.from === 'app' && item.sender?.sessionId === child.id)).toEqual([]);

    await harness.api('POST', `${leadUrl}/answer`, { questionId: leadQuestion.id, answer: 'The focused change' });
    await waitForItem(harness, lead.id, (item) => item.kind === 'user' && item.text === 'Human queued prompt');
    const delivered = (await chat(lead.id)).items.filter((item) => item.kind === 'user' && item.from === 'app' && item.sender?.sessionId === child.id);
    expect(delivered.map((item) => item.text)).toEqual(pending.map((item) => item.text));
  }, 90_000);

  it('lists, edits and reverts the agent and skill library over HTTP', async () => {
    const cwd = encodeURIComponent(harness.workspace);
    const agents = await harness.api<{ agents: Array<{ id: string; origin: string }> }>('GET', `/api/agents?cwd=${cwd}`);
    expect(agents.agents.some((agent) => agent.id === 'default' && agent.origin === 'builtin')).toBe(true);

    const skills = await harness.api<{ skills: Array<{ name: string; origin: string }> }>('GET', `/api/skills?cwd=${cwd}`);
    expect(skills.skills.some((skill) => skill.name === 'ui-check' && skill.origin === 'builtin')).toBe(true);

    const original = await harness.api<{ content: string }>('GET', `/api/agents/code-reviewer/content?cwd=${cwd}`);
    await harness.api('PUT', '/api/agents/code-reviewer/content', {
      content: original.content.replace('You are a senior code reviewer.', 'You are my reviewer.'),
      target: 'user',
      cwd: harness.workspace,
    });
    const edited = await harness.api<{ agents: Array<{ id: string; origin: string; overridesBuiltin?: boolean }> }>('GET', `/api/agents?cwd=${cwd}`);
    const copy = edited.agents.find((agent) => agent.id === 'code-reviewer');
    expect(copy?.origin).toBe('user');
    expect(copy?.overridesBuiltin).toBe(true);

    await harness.api('POST', '/api/agents/code-reviewer/revert', {});
    const restored = await harness.api<{ agents: Array<{ id: string; origin: string }> }>('GET', `/api/agents?cwd=${cwd}`);
    expect(restored.agents.find((agent) => agent.id === 'code-reviewer')?.origin).toBe('builtin');
  }, 30_000);

  it('adds, tests and removes an MCP server over HTTP', async () => {
    const serverFile = path.join(harness.workspace, 'fake-mcp.mjs');
    fs.writeFileSync(serverFile, `
import readline from 'node:readline';
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.method === 'initialize') send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'integration-mcp', version: '0.1.0' } } });
  else if (message.method === 'tools/list') send({ jsonrpc: '2.0', id: message.id, result: { tools: [{ name: 'integration_ping', description: 'Ping', inputSchema: { type: 'object', properties: {} } }] } });
  else if (message.id !== undefined) send({ jsonrpc: '2.0', id: message.id, result: {} });
});
`);
    await harness.api('POST', '/api/mcp', {
      name: 'integration-fake',
      target: 'user',
      cwd: harness.workspace,
      config: { type: 'local', command: process.execPath, args: [serverFile], tools: ['*'] },
    });
    const list = await harness.api<{ servers: Array<{ name: string; origin: string; enabled: boolean }> }>('GET', `/api/mcp?cwd=${encodeURIComponent(harness.workspace)}`);
    expect(list.servers.find((server) => server.name === 'integration-fake')).toMatchObject({ origin: 'user', enabled: true });

    const tested = await harness.api<{ ok: boolean; tools: Array<{ name: string }> }>('POST', '/api/mcp/integration-fake/test', { cwd: harness.workspace });
    expect(tested.ok).toBe(true);
    expect(tested.tools.map((tool) => tool.name)).toEqual(['integration_ping']);

    const session = await createSession('Say hello with the MCP server available.');
    const toolNames = await harness.waitFor(async () => {
      const data = await harness.api<{ tools: string[] }>('GET', `/api/sessions/${session.id}/tools`);
      return data.tools.find((tool) => tool.includes('integration_ping')) ?? null;
    }, 15_000);
    expect(toolNames).toMatch(/^mcp__.*integration_ping$/);

    await harness.api('POST', '/api/mcp/integration-fake/toggle', { cwd: harness.workspace, enabled: false });
    const off = await harness.api<{ servers: Array<{ name: string; enabled: boolean }> }>('GET', `/api/mcp?cwd=${encodeURIComponent(harness.workspace)}`);
    expect(off.servers.find((server) => server.name === 'integration-fake')?.enabled).toBe(false);

    await harness.api('DELETE', '/api/mcp/integration-fake?cwd=' + encodeURIComponent(harness.workspace));
    const after = await harness.api<{ servers: Array<{ name: string }> }>('GET', `/api/mcp?cwd=${encodeURIComponent(harness.workspace)}`);
    expect(after.servers.some((server) => server.name === 'integration-fake')).toBe(false);
  }, 60_000);

  it('creates an isolated git worktree for a session', async () => {
    const repoDir = path.join(harness.workspace, 'repo');
    fs.mkdirSync(repoDir, { recursive: true });
    fs.writeFileSync(path.join(repoDir, 'index.js'), 'console.log(1)\n');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repoDir, encoding: 'utf8', windowsHide: true });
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

  it('records the skills a session used, and when', async () => {
    type Payload = { uses: Array<{ name: string; how: string; at: string }>; skills: Array<{ name: string; source: string }> };
    const session = await createSession('Use the review skill.', { skills: ['pr-review'] });
    let payload = await harness.api<Payload>('GET', `/api/sessions/${session.id}/skills`);
    expect(payload.uses).toEqual([expect.objectContaining({ name: 'pr-review', how: 'picked' })]);
    expect(payload.skills.map((entry) => entry.name)).toEqual(['pr-review']);

    // A skill added mid-session is recorded when it is added, not when the session started.
    await harness.api('POST', `/api/sessions/${session.id}/config`, { skills: ['pr-review', 'ui-check'] });
    payload = await harness.api<Payload>('GET', `/api/sessions/${session.id}/skills`);
    expect(payload.uses.filter((use) => use.name === 'ui-check' && use.how === 'picked')).toHaveLength(1);
    expect(payload.uses.filter((use) => use.name === 'pr-review')).toHaveLength(1);
    expect(payload.skills.map((entry) => entry.name)).toEqual(['pr-review', 'ui-check']);

    // The summary carries the names, so the sessions panel can show a count without another call.
    const state = await harness.api<{ sessions: Array<{ id: string; skillsUsed?: string[] }> }>('GET', '/api/state');
    expect(state.sessions.find((item) => item.id === session.id)?.skillsUsed).toEqual(['pr-review', 'ui-check']);
  }, 60_000);

  it('records a skill the agent opened itself', async () => {
    const projectSkill = path.join(harness.workspace, '.github', 'skills', 'from-project', 'SKILL.md');
    fs.mkdirSync(path.dirname(projectSkill), { recursive: true });
    fs.writeFileSync(projectSkill, '---\nname: from-project\ndescription: opened by the read test\n---\nDo the thing.\n');
    const session = await createSession('[skill] use the project skill');
    const read = await harness.waitFor(async () => {
      const data = await harness.api<{ uses: Array<{ name: string; how: string; path?: string }> }>('GET', `/api/sessions/${session.id}/skills`);
      return data.uses.find((use) => use.name === 'from-project' && use.how === 'read') ?? null;
    });
    expect(read.path).toBe(projectSkill);
  }, 60_000);

  describe('secrets', () => {
    it('lists names only, and never the value', async () => {
      type State = { secrets: Array<{ name: string; updatedAt: string }>; max: number; store: string };
      // Each workspace has its own secrets; the listing never carries a value, only the value route does (for the user).
      const created = await harness.api<State>('POST', '/api/secrets', { name: 'e2e test token', value: 'value-that-must-not-come-back', scope: 'ws-a' });
      expect(JSON.stringify(created)).not.toContain('value-that-must-not-come-back');
      expect(created.secrets).toEqual([{ name: 'E2E_TEST_TOKEN', updatedAt: expect.any(String) }]);
      expect(created.store).toContain('secrets.json');

      const listed = await harness.api<State>('GET', '/api/secrets?scope=ws-a');
      expect(listed.secrets.map((secret) => secret.name)).toEqual(['E2E_TEST_TOKEN']);
      expect((await harness.api<State>('GET', '/api/secrets?scope=ws-b')).secrets).toEqual([]);
      expect(await harness.api<{ value: string | null }>('GET', '/api/secrets/E2E_TEST_TOKEN/value?scope=ws-a')).toEqual({ value: 'value-that-must-not-come-back' });

      const removed = await harness.api<State>('DELETE', '/api/secrets/E2E_TEST_TOKEN?scope=ws-a');
      expect(removed.secrets).toEqual([]);
    });

    it('refuses a name that would break the shell', async () => {
      await expect(harness.api('POST', '/api/secrets', { name: 'PATH', value: 'nope' })).rejects.toThrow(/used by the system/);
    });

    it('masks a stored value when it shows up in the conversation', async () => {
      const value = 'e2e-secret-value-123';
      await harness.api('POST', '/api/secrets', { name: 'E2E_TEST_TOKEN', value });
      const session = await createSession(`The token is ${value}.`);
      await harness.waitFor(async () => {
        const data = await chat(session.id);
        return data.items.find((item) => item.kind === 'assistant') ?? null;
      });
      const data = await chat(session.id);
      const stored = JSON.stringify(data.items);
      expect(stored).not.toContain(value);
      expect(stored).toContain('***E2E_TEST_TOKEN***');
      await harness.api('DELETE', '/api/secrets/E2E_TEST_TOKEN');
    }, 60_000);
  });

  it('gives every session an emoji, and lets the agent set one', async () => {
    type State = { sessions: Array<{ id: string; emoji?: string }> };
    const session = await createSession('Name this session.');
    const initial = await harness.api<State>('GET', '/api/state');
    expect(initial.sessions.find((item) => item.id === session.id)?.emoji).toBe('💬');

    await harness.api('POST', `/api/sessions/${session.id}/message`, { text: '[emoji] pick a face for this one' });
    const chosen = await harness.waitFor(async () => {
      const data = await harness.api<State>('GET', '/api/state');
      return data.sessions.find((item) => item.id === session.id)?.emoji === '🛠️' ? '🛠️' : null;
    });
    expect(chosen).toBe('🛠️');
  }, 60_000);
});
