import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CostInternals, CostSummary, SessionCost } from '@howlness/protocol';
import { repoRoot, startEngine, type Harness, type TimelineLike } from './helpers/engine.js';
import { freePort } from './helpers/engine-chat.js';

/** The cost record on both backends, with the mock model and the fake Copilot CLI. */
let engine: Harness;
let logs = '';
let scope = '';
const DAY = 86_400_000;
const period = () => `from=${Date.now() - DAY}&to=${Date.now() + DAY}`;
const spent = (summary: CostSummary) => summary.total.reduce((sum, cell) => sum + cell.cost, 0);
const costs = (backend: string, id = scope) => engine.api<CostSummary>('GET', `/api/costs?backend=${backend}&bucket=hour&${period()}${id ? `&workspace=${id}` : ''}`);
const chat = (id: string) => engine.api<{ items: TimelineLike[] }>('GET', `/api/sessions/${id}/chat`);
const sessionCost = (id: string) => engine.api<SessionCost>('GET', `/api/sessions/${id}/costs`);
const post = <T>(url: string, body: unknown = {}) => engine.api<T>('POST', url, body);
type Session = { id: string; costUsd: number; state: string; parentId?: string | null; copilotSessionId?: string };
const state = () => engine.api<{ sessions: Session[]; mock: boolean }>('GET', '/api/state');
const idle = (id: string) => engine.waitFor(async () => {
  const session = (await state()).sessions.find((item) => item.id === id);
  const items = (await chat(id)).items;
  return session && session.state !== 'running' && items.some((item) => item.kind === 'assistant') ? session : null;
});
const start = async (prompt: string, extra: Record<string, unknown> = {}) => {
  const session = await post<Session>(`/api/scopes/${scope}/sessions`, { prompt, title: prompt, ...extra });
  return idle(session.id);
};

const boot = async (previous?: Harness) => startEngine(await freePort(), {
  ...(previous ? { dataDir: previous.dataDir, workspace: previous.workspace } : {}),
  env: { HOWLNESS_COPILOT_LOG_DIR: logs },
});

describe('the cost record', () => {
  beforeAll(async () => {
    fs.mkdirSync(path.join(repoRoot, '.test-tmp'), { recursive: true });
    logs = fs.mkdtempSync(path.join(repoRoot, '.test-tmp', 'cost-logs-'));
    engine = await boot();
    scope = (await post<{ id: string }>('/api/scopes', { kind: 'folder', path: engine.workspace })).id;
    expect((await state()).mock).toBe(true);
  }, 90_000);
  afterAll(async () => {
    await engine?.stop();
    fs.rmSync(logs, { recursive: true, force: true });
  });

  it('adds up to what the PI sessions cost, sub-agents included, also after a restart and a deletion', async () => {
    const plain = await start('[tool] run something');
    const parent = await start('[sub] explore and report');
    const everything = async () => (await state()).sessions.reduce((sum, item) => sum + item.costUsd, 0);
    await engine.waitFor(async () => ((await state()).sessions.every((item) => item.state !== 'running') ? true : null));
    const own = await sessionCost(plain.id);
    expect(own.total).toBeGreaterThan(0);
    expect(own.total).toBeCloseTo((await idle(plain.id)).costUsd, 6);
    expect(own.other).toBe(0);
    expect(own.turns).toHaveLength(1);
    expect(own.turns[0]).toMatchObject({ prompt: '[tool] run something', end: 'done' });
    expect(own.turns[0]!.calls).toBeGreaterThan(1);
    expect(own.parts.reduce((sum, value) => sum + value, 0)).toBeCloseTo(own.total, 6);
    expect((await sessionCost(parent.id)).turns[0]!.subagents).toBeGreaterThan(0);

    const total = await everything();
    const before = await costs('openrouter');
    expect(spent(before)).toBeCloseTo(total, 5);
    expect((await costs('copilot')).total).toEqual([]);

    await engine.stop({ keep: true });
    engine = await boot(engine);
    expect(spent(await costs('openrouter'))).toBeCloseTo(total, 5);

    await engine.api('DELETE', `/api/sessions/${plain.id}`);
    const after = await costs('openrouter');
    expect(spent(after)).toBeCloseTo(total, 5);
    expect(after.groups.sessions.find((row) => row.name === 'Deleted sessions')?.cells[0]?.cost).toBeCloseTo(own.total, 6);
  }, 150_000);

  it('starts a session again from zero when its history is deleted, and keeps the workspace total', async () => {
    const session = await start('Clear me later');
    const total = spent(await costs('openrouter'));
    await post(`/api/sessions/${session.id}/clear-history`);
    expect(await sessionCost(session.id)).toMatchObject({ total: 0, turns: [] });
    expect(spent(await costs('openrouter'))).toBeCloseTo(total, 6);
  }, 60_000);

  it('measures what howlness adds to a session', async () => {
    const internals = await engine.api<CostInternals>('GET', `/api/costs/internals?backend=openrouter&${period()}`);
    expect(internals.start!.instructions).toBeGreaterThan(500);
    expect(internals.instructions.map((item) => item.name)).toContain('Working principles');
    expect(internals.definitions.find((item) => item.name === 'howlness')!.tokens).toBeGreaterThan(1000);
    expect(internals.instructions[0]!.cost).toBeGreaterThan(0);
  });

  it('keeps a mark on a reply, and takes it back', async () => {
    const session = await start('Rate this');
    const reply = (await chat(session.id)).items.filter((item) => item.kind === 'assistant').at(-1)! as { id: string; rating?: number };
    await post(`/api/sessions/${session.id}/rating`, { itemId: reply.id, value: 1 });
    const marked = async () => (await chat(session.id)).items.find((item) => (item as { id: string }).id === reply.id) as { rating?: number };
    expect((await marked()).rating).toBe(1);
    expect((await costs('openrouter')).groups.models.reduce((sum, row) => sum + (row.up ?? 0), 0)).toBe(1);
    await post(`/api/sessions/${session.id}/rating`, { itemId: reply.id, value: 0 });
    expect((await marked()).rating).toBeUndefined();
    await expect(post(`/api/sessions/${session.id}/rating`, { itemId: 'nope', value: 1 })).rejects.toThrow('404');
  }, 60_000);

  it('gives read_costs to a review session only, and refuses a bad period', async () => {
    const tools = async (id: string) => (await engine.api<{ tools: string[] }>('GET', `/api/sessions/${id}/tools`)).tools;
    const plain = await start('Nothing special');
    const review = await start('Review the costs', { costReview: { level: 'workspace', from: Date.now() - DAY, to: Date.now() } });
    expect(await tools(plain.id)).not.toContain('read_costs');
    expect(await tools(review.id)).toContain('read_costs');
    await expect(engine.api('GET', '/api/costs?bucket=day&from=5&to=1')).rejects.toThrow('400');
  }, 90_000);

  it('files the calls of the Copilot log under the turn that made them', async () => {
    await post('/api/settings', { backend: 'copilot' });
    await engine.waitFor(async () => ((await engine.api<{ backend: string; copilot?: { signedIn: boolean } }>('GET', '/api/state')).copilot?.signedIn ? true : null));
    const session = await start('Hello Copilot');
    const file = path.join(engine.dataDir, 'sessions');
    const index = fs.readdirSync(engine.dataDir).concat(fs.existsSync(file) ? fs.readdirSync(file).map((name) => path.join('sessions', name)) : [])
      .filter((name) => name.endsWith('.json')).map((name) => fs.readFileSync(path.join(engine.dataDir, name), 'utf8')).find((text) => text.includes('copilotSessionId'));
    const cli = /"copilotSessionId":\s*"([^"]+)"/.exec(index ?? '')?.[1];
    expect(cli).toBeTruthy();
    fs.mkdirSync(path.join(logs, cli!), { recursive: true });
    fs.writeFileSync(path.join(logs, cli!, 'events.jsonl'), `${JSON.stringify({
      type: 'session.usage_record', timestamp: new Date().toISOString(),
      data: { usage: { model: 'fake-fast', inputTokens: 1000, outputTokens: 10, copilotUsage: { totalNanoAiu: 25e9 } } },
    })}\n`);
    const cost = await sessionCost(session.id);
    expect(cost.total).toBeCloseTo(0.25, 10);
    expect(cost.turns).toHaveLength(1);
    expect(cost.turns[0]!.prompt).toBe('Hello Copilot');
    expect(spent(await costs('copilot'))).toBeCloseTo(0.25, 10);
  }, 90_000);
});
