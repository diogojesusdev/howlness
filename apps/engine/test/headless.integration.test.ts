import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { expect, it } from 'vitest';
import type { ChatPayload, SessionSummary } from '@howlness/protocol';
import { startEngine } from './helpers/engine.js';

const lease = () => randomBytes(32).toString('hex');
interface TurnStatus {
  events: Array<{ type: string; text?: string; reason?: string; sessionId?: string }>;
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
