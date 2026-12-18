import fs from 'node:fs';
import net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentMemoryState, ChangeDetail, ChecksReport, OpenSpecConfigPayload, Scope, SessionSummary } from '@howlness/protocol';
import { startEngine, waitForItem, type Harness } from './helpers/engine.js';
import { copyFixture } from './openspec/fixtures.js';

/**
 * Phase 5 (5.1, 5.4) on a booted engine with the mock model: a note any
 * session of the folder saves with memory_save is in the system prompt of the
 * next session of that folder, tagged or not, the user edits the memory
 * through the routes, and turning SonarQube on puts it in the Checks strip.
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
const NOTE = 'Run pnpm test from the repo root';
const systemReply = (sessionId: string) => waitForItem(harness, sessionId, (item) => item.kind === 'assistant' && /System prompt has/.test(item.text ?? ''), 90_000);

describe('OpenSpec parity (engine)', () => {
  beforeAll(async () => {
    harness = await startEngine(await freePort());
    store = copyFixture('tdd-store');
    scope = await harness.api<Scope>('POST', '/api/scopes', { kind: 'folder', path: store });
    // The code stages need a repo picked for the change: this store's own folder is its target here.
    await harness.api('PUT', `/api/scopes/${scope.id}/openspec/changes/harden-auth/repos`, { repos: [{ kind: 'folder', path: store }] });
  }, 90_000);

  afterAll(() => {
    harness?.stop();
    if (store) fs.rmSync(store, { recursive: true, force: true });
  });

  it('shows a note saved with memory_save to the next tagged session only', async () => {
    const { session: orchestrator } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/harden-auth/change-master`, {});
    await harness.api('POST', `/api/sessions/${orchestrator.id}/message`, { text: call('memory_save', { text: NOTE, priority: 'high' }) });
    const saved = await waitForItem(harness, orchestrator.id, (item) => item.kind === 'tool' && item.name === 'memory_save' && item.resultText !== undefined, 60_000);
    expect(saved.resultText).toMatch(/^Saved M-[0-9a-f]{6} \(high\)/);
    const memory = await harness.api<AgentMemoryState>('GET', `${base()}/memory`);
    expect(memory.memories).toEqual([expect.objectContaining({ text: NOTE, priority: 'high', by: 'agent' })]);

    // A new stage session and a plain session of the same folder are both told.
    // (Code quality: its template asks no question, which the mock would turn into ask_user.)
    const { session: quality } = await harness.api<{ session: SessionSummary }>('POST', `${base()}/changes/harden-auth/stages/Code%20quality`, { notes: '[system pnpm test]' });
    expect((await systemReply(quality.id)).text).toMatch(/System prompt has "pnpm test":\nM-[0-9a-f]{6} \[high\] Run pnpm test from the repo root/);
    const plain = await harness.api<SessionSummary>('POST', `/api/scopes/${scope.id}/sessions`, { prompt: '[system pnpm test]' });
    expect((await systemReply(plain.id)).text).toMatch(/System prompt has "pnpm test":\nM-[0-9a-f]{6} \[high\] Run pnpm test from the repo root/);
  }, 240_000);

  it('lets the user add, re-prioritise and delete notes', async () => {
    const added = await harness.api<AgentMemoryState>('POST', `${base()}/memory`, { text: 'Prefer small PRs', priority: 'low' });
    const note = added.memories.find((item) => item.text === 'Prefer small PRs')!;
    expect(note).toMatchObject({ by: 'user', priority: 'low' });
    const raised = await harness.api<AgentMemoryState>('PUT', `${base()}/memory/${note.id}`, { priority: 'normal' });
    expect(raised.memories.find((item) => item.id === note.id)?.priority).toBe('normal');
    await expect(harness.api('POST', `${base()}/memory`, { text: 'token: abcdefghijklmnop' })).rejects.toThrow(/400.*secret/);
    // The user may delete a high note while lower ones exist; an agent may not.
    const high = raised.memories.find((item) => item.priority === 'high')!;
    const after = await harness.api<AgentMemoryState>('DELETE', `${base()}/memory/${high.id}`);
    expect(after.memories.map((item) => item.text)).toEqual(['Prefer small PRs']);
    await expect(harness.api('DELETE', `${base()}/memory/M-000000`)).rejects.toThrow(/404/);
  }, 60_000);

  it('puts SonarQube in the Checks strip once it is turned on', async () => {
    const config = await harness.api<OpenSpecConfigPayload>('GET', '/api/openspec/config');
    expect(config.shipped[0]).toEqual(expect.objectContaining({ name: 'SonarQube', enabled: false, needs: 'Docker', check: true }));
    const before = await harness.api<ChecksReport>('GET', `${base()}/changes/harden-auth/checks`);
    expect(before.checks.map((check) => check.name)).toEqual(['E2E Validation', 'Code Review']);

    const on = await harness.api<OpenSpecConfigPayload>('PUT', '/api/openspec/config', { shippedStages: { SonarQube: true } });
    expect(on.shipped[0]).toMatchObject({ enabled: true });
    const after = await harness.api<ChecksReport>('GET', `${base()}/changes/harden-auth/checks`);
    expect(after.checks.map((check) => check.name)).toEqual(['E2E Validation', 'Code Review', 'SonarQube']);
    expect(after.checks.find((check) => check.name === 'SonarQube')).toMatchObject({ icon: '📡', run: { kind: 'never' } });
    const detail = await harness.api<ChangeDetail>('GET', `${base()}/changes/harden-auth`);
    expect(detail.actions.find((action) => action.name === 'SonarQube')).toMatchObject({ step: 'Apply' });

    await expect(harness.api('PUT', '/api/openspec/config', { shippedStages: { Nope: true } })).rejects.toThrow(/404/);
    await harness.api('PUT', '/api/openspec/config', { shippedStages: { SonarQube: false } });
    expect((await harness.api<ChecksReport>('GET', `${base()}/changes/harden-auth/checks`)).checks.map((check) => check.name)).not.toContain('SonarQube');
  }, 60_000);
});
