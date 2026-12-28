import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { expect, it } from 'vitest';
import type { ChatPayload, SessionBundle, SessionImportResult, SessionSummary } from '@howlness/protocol';
import { startEngine } from './helpers/engine.js';

const lease = () => randomBytes(32).toString('hex');
interface TurnStatus {
  events: Array<{ type: string; text?: string; reason?: string; sessionId?: string; approval?: { id: string; toolName: string; title: string } }>;
  calls: Array<{ id: string; name: string }>;
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('No TCP port available.');
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return address.port;
}

it('keeps the headless transcript on the server and device calls with their initiating turn', async () => {
  const engine = await startEngine(await freePort(), { headless: true });
  let stopped = false;
  try {
    expect((await fetch(engine.base + '/v1/status')).status).toBe(200);
    expect((await fetch(engine.base + '/v1/status', { headers: { origin: 'https://example.test' } })).status).toBe(403);
    await expect(engine.api('GET', '/api/settings')).rejects.toThrow(/404/);
    await expect(engine.api('POST', '/v1/sessions', { backend: 'copilot' })).rejects.toThrow(/OpenRouter or DeepSeek/);
    const { bootId } = await engine.api<{ bootId: string }>('GET', '/v1/status');
    const { session } = await engine.api<{ session: SessionSummary }>('POST', '/v1/sessions', { title: 'Phone test' });
    expect(session.kind).toBe('work');
    expect(session.mode).toBe('normal');

    const start = '/v1/sessions/' + session.id + '/turns';
    const id = lease();
    const status = () => engine.api<TurnStatus>('POST', '/v1/turn', { id });
    const text = '[call device_tool {"name":"device_info","args":{}}]';
    const input = {
      id, bootId, profile: 'live', text,
      tools: [{ name: 'device_info', description: 'Read the phone name', parameters: { type: 'object' } }],
    };
    await engine.api('POST', start, input);
    const call = await engine.waitFor(async () => (await status()).calls[0]);
    expect(call.name).toBe('device_info');
    await expect(engine.api('POST', start, { ...input, id: lease() })).rejects.toThrow(/409/);
    await expect(engine.api('POST', '/v1/turn/claim', { id: lease(), callId: call.id })).rejects.toThrow(/404/);
    const claim = () => engine.api('POST', '/v1/turn/claim', { id, callId: call.id });
    await expect(claim()).resolves.toEqual({ claimed: true });
    await expect(claim()).resolves.toEqual({ claimed: false });
    expect((await status()).calls).toEqual([]);
    const result = () => engine.api('POST', '/v1/turn/result', {
      id, callId: call.id, result: { ok: true, text: 'Phone result' },
    });
    await expect(result()).resolves.toEqual({ accepted: true });
    await expect(result()).resolves.toEqual({ accepted: false });
    await engine.waitFor(async () => (await status()).events.find((event) => event.type === 'done' && event.reason === 'done'));

    const profileId = lease();
    await engine.api('POST', start, { id: profileId, bootId, profile: 'live', text: '[system AIssist Live]' });
    const profile = await engine.waitFor(async () => {
      const current = await engine.api<TurnStatus>('POST', '/v1/turn', { id: profileId });
      return current.events.some((event) => event.type === 'done') ? current : null;
    });
    expect(profile.events.find((event) => event.text?.includes('System prompt has "AIssist Live"'))).toBeDefined();

    const delegationId = lease();
    await engine.api('POST', start, {
      id: delegationId, bootId, profile: 'phone',
      text: '[call task {"task":"Check whether the word howlness has eight letters.","name":"Letter check"}]',
    });
    const delegated = await engine.waitFor(async () => {
      const current = await engine.api<TurnStatus>('POST', '/v1/turn', { id: delegationId });
      return current.events.some((event) => event.type === 'done') ? current : null;
    });
    const launched = delegated.events.filter((event) => event.type === 'delegated');
    expect(launched).toHaveLength(1);
    const childId = launched[0]!.sessionId!;
    const childPrompt = 'Reply once more with your letter count.';
    const followupId = lease();
    await engine.api('POST', start, {
      id: followupId, bootId, profile: 'phone',
      text: `[call message_session ${JSON.stringify({ session_id: childId, text: childPrompt })}]`,
    });
    const followup = await engine.waitFor(async () => {
      const current = await engine.api<TurnStatus>('POST', '/v1/turn', { id: followupId });
      return current.events.some((event) => event.type === 'done') ? current : null;
    });
    expect(followup.events.filter((event) => event.type === 'delegated')).toEqual([]);
    await engine.waitFor(async () => {
      const chat = await engine.api<ChatPayload>('GET', '/v1/sessions/' + childId + '/chat');
      return chat.items.find((item) => item.kind === 'user' && item.text === childPrompt);
    });

    await engine.stop({ keep: true });
    stopped = true;
    const restarted = await startEngine(await freePort(), {
      headless: true, dataDir: engine.dataDir, workspace: engine.workspace,
    });
    try {
      const chat = await restarted.api<ChatPayload>('GET', '/v1/sessions/' + session.id + '/chat');
      expect(chat.items.some((item) => item.kind === 'user' && item.text === text)).toBe(true);
      expect(JSON.stringify(chat)).not.toContain(id);
      await expect(restarted.api('POST', start, input)).rejects.toThrow(/restarted/);
    } finally {
      await restarted.stop();
    }
  } finally {
    if (!stopped) await engine.stop();
  }
}, 90_000);


it('gives headless turns normal presets and approvals, and auto-allows child sessions', async () => {
  const engine = await startEngine(await freePort(), { headless: true });
  try {
    const { bootId } = await engine.api<{ bootId: string }>('GET', '/v1/status');
    const { session } = await engine.api<{ session: SessionSummary }>('POST', '/v1/sessions', { title: 'Tools test' });
    const chat = () => engine.api<ChatPayload>('GET', '/v1/sessions/' + session.id + '/chat');
    const start = (id: string, text: string, profile = 'desktop') => engine.api('POST', '/v1/sessions/' + session.id + '/turns', { id, bootId, profile, text });

    // In Safe mode a foreground shell call waits for the connected client's approval (Auto would ask the model).
    await engine.api('POST', '/v1/api/sessions/' + session.id + '/config', { approvals: 'safe' });
    const turnId = lease();
    await start(turnId, '[call bash {"command":"echo approved-on-server"}]');
    const approval = await engine.waitFor(async () => (await chat()).approvals.find((item) => !item.decision) ?? null);
    expect(approval.toolName).toBe('bash');
    await expect(engine.api('POST', '/v1/sessions/' + session.id + '/approval', { approvalId: approval.id, decision: 'maybe' })).rejects.toThrow(/400/);
    await engine.api('POST', '/v1/sessions/' + session.id + '/approval', { approvalId: approval.id, decision: 'allow_once' });
    const ran = await engine.waitFor(async () => {
      const data = await chat();
      const tool = data.items.find((item) => item.kind === 'tool' && item.name === 'bash' && item.ok === true);
      return tool && data.approvals.every((item) => item.decision) ? data : null;
    });
    expect(ran.items.find((item) => item.kind === 'tool' && item.name === 'bash')?.resultText).toContain('approved-on-server');
    await engine.waitFor(async () => (await chat()).items.find((item) => item.kind === 'assistant' && item.text?.includes('tool call finished')));
    const done = async (id: string) => engine.waitFor(async () => {
      const current = await engine.api<TurnStatus>('POST', '/v1/turn', { id });
      return current.events.some((event) => event.type === 'done') ? current : null;
    });
    await done(turnId);

    // The tools headless turns cannot draw cards for are not offered: the model asks in prose.
    const excluded = lease();
    await start(excluded, '[call ask_user {"question":"Should I continue?"}]');
    const asked = await engine.waitFor(async () => {
      const data = await chat();
      const tool = data.items.find((item) => item.kind === 'tool' && item.name === 'ask_user');
      return tool && tool.resultText !== undefined ? data : null;
    });
    expect(asked.questions).toEqual([]);
    expect(asked.items.find((item) => item.kind === 'tool' && item.name === 'ask_user')?.ok).toBe(false);
    await done(excluded);

    // A child spawned by task has the server tools (web included) and keeps running without a client: its approval-needing call runs.
    const childTurn = lease();
    const childPrompt = '[call web_fetch {"url":"http://127.0.0.1:9/x"}] [call web_search {}] [call bash {"command":"echo child-auto-allowed"}] Check the tools.';
    await start(childTurn, `[call task ${JSON.stringify({ task: childPrompt, name: 'Tool check' })}]`);
    const delegated = await engine.waitFor(async () => {
      const current = await engine.api<TurnStatus>('POST', '/v1/turn', { id: childTurn });
      return current.events.find((event) => event.type === 'delegated') ?? null;
    });
    const childId = delegated.sessionId!;
    const childChat = () => engine.api<ChatPayload>('GET', '/v1/sessions/' + childId + '/chat');
    const child = await engine.waitFor(async () => {
      const data = await childChat();
      const tools = data.items.filter((item) => item.kind === 'tool');
      const names = tools.map((item) => item.name);
      const bash = tools.find((item) => item.name === 'bash');
      return names.includes('web_fetch') && names.includes('web_search') && names.includes('bash')
        && bash?.resultText !== undefined && tools.every((item) => item.resultText !== undefined)
        && data.approvals.length === 0 ? data : null;
    }, 30_000);
    const childTools = child.items.filter((item) => item.kind === 'tool');
    expect(childTools.find((item) => item.name === 'web_fetch')?.resultText).toMatch(/not a public website|Error/);
    expect(childTools.find((item) => item.name === 'web_search')?.resultText).toMatch(/Validation failed|needs a query/);
    expect(childTools.find((item) => item.name === 'bash')?.resultText).toContain('child-auto-allowed');

    // Once a client sends its own turn to that child, the client is asked again.
    await done(childTurn);
    await engine.waitFor(async () => {
      const { sessions } = await engine.api<{ sessions: SessionSummary[] }>('GET', '/v1/sessions');
      const found = sessions.find((item) => item.id === childId);
      return found && found.state !== 'running' && found.state !== 'needs' ? found : null;
    });
    await engine.api('POST', '/v1/api/sessions/' + childId + '/config', { approvals: 'safe' });
    const followUp = lease();
    await engine.api('POST', '/v1/sessions/' + childId + '/turns', { id: followUp, bootId, profile: 'desktop', text: '[call bash {"command":"echo asked-again"}]' });
    const waiting = await engine.waitFor(async () => (await childChat()).approvals.find((item) => !item.decision) ?? null);
    expect(waiting.toolName).toBe('bash');
    await engine.api('POST', '/v1/sessions/' + childId + '/approval', { approvalId: waiting.id, decision: 'deny' });
    await done(followUp);
  } finally {
    await engine.stop();
  }
}, 90_000);


it('serves the chat-scoped engine API for the shared conversation UI', async () => {
  const engine = await startEngine(await freePort(), { headless: true });
  try {
    const { session } = await engine.api<{ session: SessionSummary }>('POST', '/v1/sessions', { title: 'Parity test' });
    const base = '/v1/api';

    const state = await engine.api<{ scopes: Array<{ id: string; kind: string }>; sessions: SessionSummary[]; presets: unknown[] }>('GET', base + '/state');
    expect(state.scopes.length).toBeGreaterThan(0);
    expect(state.sessions.find((item) => item.id === session.id)?.scopeId).toBe(state.scopes[0]!.id);
    expect(state.sessions.some((item) => item.id === session.id)).toBe(true);
    expect(state.presets.length).toBeGreaterThan(0);

    const models = await engine.api<{ models: unknown[] }>('GET', base + '/models');
    expect(Array.isArray(models.models)).toBe(true);
    const scratchId = state.scopes[0]!.id;
    const skills = await engine.api<{ skills: unknown[] }>('GET', `${base}/skills?cwd=${encodeURIComponent(engine.workspace)}&scopeId=${scratchId}`);
    const agents = await engine.api<{ agents: unknown[] }>('GET', `${base}/agents?cwd=${encodeURIComponent(engine.workspace)}&scopeId=${scratchId}`);
    expect(Array.isArray(skills.skills)).toBe(true);
    expect(agents.agents.length).toBeGreaterThan(0);

    const configured = await engine.api<SessionSummary>('POST', `${base}/sessions/${session.id}/config`, { mode: 'autopilot' });
    expect(configured.mode).toBe('autopilot');
    await engine.api('POST', `${base}/sessions/${session.id}/rename`, { title: 'Renamed from a shared client' });
    const renamed = await engine.api<{ sessions: SessionSummary[] }>('GET', base + '/state');
    expect(renamed.sessions.find((item) => item.id === session.id)?.title).toBe('Renamed from a shared client');

    await engine.api('POST', `${base}/sessions/${session.id}/archive`, { archived: true });
    expect((await engine.api<{ sessions: SessionSummary[] }>('GET', base + '/state')).sessions.find((item) => item.id === session.id)?.archivedAt).toBeTruthy();
    await engine.api('POST', `${base}/sessions/${session.id}/archive`, { archived: false });

    for (const route of ['chat', 'plan', 'tools', 'skills', 'usage']) {
      await expect(engine.api('GET', `${base}/sessions/${session.id}/${route}`)).resolves.toBeDefined();
    }

    const sent = await engine.api<{ ok: boolean; queued: boolean }>('POST', `${base}/sessions/${session.id}/message`, { text: 'Hello from the shared client.' });
    expect(sent.ok).toBe(true);
    const chat = await engine.waitFor(async () => {
      const current = await engine.api<ChatPayload>('GET', `${base}/sessions/${session.id}/chat`);
      return current.items.find((item) => item.kind === 'user' && item.text === 'Hello from the shared client.') ? current : null;
    });
    expect(chat.items.some((item) => item.kind === 'user')).toBe(true);
    await engine.api('POST', `${base}/sessions/${session.id}/abort`, {});
    await engine.waitFor(async () => {
      const found = (await engine.api<{ sessions: SessionSummary[] }>('GET', base + '/state')).sessions.find((item) => item.id === session.id);
      return found && found.state !== 'running' && found.state !== 'needs' ? found : null;
    });

    // A message sent through the chat API has someone watching: its shell call asks instead of running.
    await engine.api('POST', `${base}/sessions/${session.id}/config`, { mode: 'normal', approvals: 'safe' });
    await engine.api('POST', `${base}/sessions/${session.id}/message`, { text: '[call bash {"command":"echo driven"}]' });
    const waiting = await engine.waitFor(async () =>
      (await engine.api<ChatPayload>('GET', `${base}/sessions/${session.id}/chat`)).approvals.find((item) => !item.decision) ?? null);
    expect(waiting.toolName).toBe('bash');
    await engine.api('POST', `${base}/sessions/${session.id}/approval`, { approvalId: waiting.id, decision: 'deny' });

    // An encoded path that climbs out of the mirrored routes must not exist.
    await expect(engine.api('GET', base + '/settings')).rejects.toThrow(/404/);
  } finally {
    await engine.stop();
  }
}, 90_000);


it('exports a session as a bundle, imports it as a copy and links a moved session to the shared server', async () => {
  const shared = await startEngine(await freePort(), { headless: true });
  let local: Awaited<ReturnType<typeof startEngine>> | null = null;
  try {
    const { session } = await shared.api<{ session: SessionSummary }>('POST', '/v1/sessions', { title: 'Travel me' });
    await shared.api('POST', '/v1/api/sessions/' + session.id + '/message', { text: 'Remember the word owl.' });
    await shared.waitFor(async () => {
      const chat = await shared.api<ChatPayload>('GET', '/v1/sessions/' + session.id + '/chat');
      return chat.items.some((item) => item.kind === 'user' && item.text === 'Remember the word owl.') ? chat.items : null;
    });
    await shared.api('POST', '/v1/api/sessions/' + session.id + '/abort', {}).catch(() => undefined);
    await shared.waitFor(async () => {
      const state = await shared.api<{ sessions: SessionSummary[] }>('GET', '/v1/api/state');
      const row = state.sessions.find((item) => item.id === session.id);
      return row && row.state !== 'running' && row.state !== 'needs' ? row : null;
    });

    const bundle = await shared.api<SessionBundle>('GET', '/v1/api/sessions/' + session.id + '/export');
    expect(bundle.version).toBe(1);
    expect(bundle.title).toBe('Travel me');
    expect(bundle.items.some((item) => item.kind === 'user' && item.text === 'Remember the word owl.')).toBe(true);
    expect(bundle.items.some((item) => item.kind === 'hook' || item.kind === 'links')).toBe(false);
    expect(JSON.stringify(bundle)).not.toContain('device_tool');

    // Importing the bundle on the server itself leaves the source session alone.
    const imported = await shared.api<SessionImportResult>('POST', '/v1/api/sessions/import', { bundle, attachments: [] });
    expect(imported.session.id).not.toBe(session.id);
    expect(imported.session.title).toBe('Travel me');
    const copy = await shared.api<ChatPayload>('GET', '/v1/api/sessions/' + imported.session.id + '/chat');
    expect(copy.items.some((item) => item.kind === 'user' && item.text === 'Remember the word owl.')).toBe(true);
    const state = await shared.api<{ sessions: SessionSummary[]; scopes: Array<{ id: string }> }>('GET', '/v1/api/state');
    expect(state.sessions.some((item) => item.id === session.id)).toBe(true);
    expect(state.sessions.find((item) => item.id === imported.session.id)?.scopeId).toBe(state.scopes[0]!.id);

    // A copilot bundle cannot be imported on the shared server, and neither can an unsupported version.
    await expect(shared.api('POST', '/v1/api/sessions/import', { bundle: { ...bundle, backend: 'copilot' }, attachments: [] }))
      .rejects.toThrow(/OpenRouter or DeepSeek/);
    await expect(shared.api('POST', '/v1/api/sessions/import', { bundle: { ...bundle, version: 2 }, attachments: [] }))
      .rejects.toThrow(/Unsupported session bundle/);
    await expect(shared.api('POST', '/v1/api/sessions/import', { bundle, attachments: [{ id: 'att_missing', name: 'x', mime: 'text/plain', size: 3, kind: 'text' }] }))
      .rejects.toThrow(/Upload the attachment again/);

    // On the desktop engine the same bundle is imported under No workspace and exported again.
    local = await startEngine(await freePort());
    const localImport = await local.api<SessionImportResult>('POST', '/api/sessions/import', { bundle, attachments: [] });
    expect(localImport.session.title).toBe('Travel me');
    const localState0 = await local.api<{ scopes: Array<{ id: string; label: string }> }>('GET', '/api/state');
    expect(localState0.scopes.find((scope) => scope.id === localImport.session.scopeId)?.label).toBe('Scratch');
    const localChat = await local.api<ChatPayload>('GET', '/api/sessions/' + localImport.session.id + '/chat');
    expect(localChat.items.some((item) => item.kind === 'user' && item.text === 'Remember the word owl.')).toBe(true);
    const again = await local.api<SessionBundle>('GET', '/api/sessions/' + localImport.session.id + '/export');
    expect(again.title).toBe('Travel me');
    expect(again.items.some((item) => item.kind === 'user' && item.text === 'Remember the word owl.')).toBe(true);

    // Making a local session point at its shared copy clears the local history and keeps the row.
    const linked = await local.api<{ session: SessionSummary }>('POST', '/api/sessions/' + localImport.session.id + '/shared', { sharedId: imported.session.id });
    expect(linked.session.sharedId).toBe(imported.session.id);
    const linkedChat = await local.api<ChatPayload>('GET', '/api/sessions/' + localImport.session.id + '/chat');
    expect(linkedChat.items).toEqual([]);
    const localState = await local.api<{ sessions: SessionSummary[] }>('GET', '/api/state');
    expect(localState.sessions.find((item) => item.id === localImport.session.id)?.sharedId).toBe(imported.session.id);
    await expect(local.api('POST', '/api/sessions/' + localImport.session.id + '/shared', { sharedId: 'not-a-uuid' })).rejects.toThrow(/Invalid shared session id/);
    await expect(local.api('POST', '/api/sessions/missing/shared', { sharedId: imported.session.id })).rejects.toThrow(/404/);
    await expect(local.api('GET', '/api/sessions/missing/export')).rejects.toThrow(/404/);
  } finally {
    if (local) await local.stop();
    await shared.stop();
  }
}, 120_000);
