import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { TimelineStore } from '../src/timeline.js';
import { tempDir } from './helpers/tmp.js';

/**
 * Smart compact (ADR-0088) end to end against a fake Copilot CLI: a large session that has been idle starts its next
 * prompt on a new CLI conversation carrying a recap, keeps its thread and its spend, and does nothing when switched off.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('rollover-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function rig() {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const scope: Scope = { id: `scope_roll_${Math.random().toString(36).slice(2, 8)}`, kind: 'folder', label: 'roll', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
  const prompts: string[] = [];
  const opened: Array<string | null> = [];
  const closed: string[] = [];
  let emit: (event: unknown) => void = () => undefined;
  const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
  const timeline = new TimelineStore();
  const host = new SessionHost({
    hub: new EventHub(),
    timeline,
    scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
    settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
    models: { cached: () => [] } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => [model],
      findModel: () => model,
      defaultModelReference: () => 'copilot/fake-model',
      reopenSession: async (options: { sessionId?: string | null; onEvent: (event: unknown) => void }) => {
        opened.push(options.sessionId ?? null);
        const id = `copilot-roll-${opened.length}`;
        return {
          id,
          currentModelId: () => 'fake-model',
          catalog: () => ({ models: [] }),
          contextSelection: () => ({ contextTier: null, contextOptions: [] }),
          prompt: async (text: string) => {
            emit = options.onEvent;
            prompts.push(text);
            emit({ type: 'assistant.end', text: `Reply ${prompts.length}.`, final: true });
            return { stopReason: 'end_turn' };
          },
          cancel: () => undefined,
          whenIdle: async () => undefined,
          close: () => undefined,
          dispose: () => undefined,
        };
      },
      closeSession: async (id: string) => { closed.push(id); },
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  const started = await host.create({ scope, title: 'roll', prompt: 'Build the exporter.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
  await started.settled;
  const record = host.records().find((entry) => entry.id === started.record.id)!;
  /** Makes the session large and its cache cold, as after a long break. */
  const goCold = (tokens: number, idleMs: number): void => {
    record.contextTokens = tokens;
    record.lastTurnEndedAt = new Date(Date.now() - idleMs).toISOString();
    record.credits = 7;
  };
  const send = async (text: string): Promise<void> => {
    const before = prompts.length;
    await host.message(record.id, text);
    const until = Date.now() + 10_000;
    while (prompts.length === before && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 15));
  };
  return { host, timeline, record, prompts, opened, closed, goCold, send };
}

const dividers = (r: Awaited<ReturnType<typeof rig>>): number => r.timeline.list(r.record.id).filter((item) => item.kind === 'compaction' && item.rollover).length;

describe('Smart compact before a prompt', () => {
  it('starts a fresh CLI conversation with a recap, and keeps the thread and the spend', async () => {
    const r = await rig();
    expect(r.host.summary(r.record).smartCompact).toBe(true);
    r.goCold(120_000, 11 * 60_000);
    await r.send('Add CSV output.');
    expect(r.opened).toHaveLength(2);
    expect(r.closed).toEqual(['copilot-roll-1']);
    expect(r.record.copilotCreditsBefore).toBe(7);
    expect(r.prompts[1]).toContain('<previous_conversation>');
    expect(r.prompts[1]).toContain('user: Build the exporter.');
    expect(r.prompts[1]).toContain('Add CSV output.');
    expect(r.prompts[1]).toContain('<harness_instructions>');
    // The prompt being sent is not also told as history.
    expect(r.prompts[1].match(/Add CSV output\./g)).toHaveLength(1);
    expect(dividers(r)).toBe(1);
    const items = r.timeline.list(r.record.id);
    expect(items.filter((item) => item.kind === 'user').map((item) => item.text)).toEqual(['Build the exporter.', 'Add CSV output.']);
    expect(r.record.contextTokens ?? 0).toBeLessThan(120_000);
    expect(r.record.compactions ?? 0).toBe(0);
  }, 30_000);

  it('leaves a session alone that is big but warm, or idle but small', async () => {
    const r = await rig();
    r.goCold(120_000, 60_000);
    await r.send('Two.');
    r.goCold(5_000, 3_600_000);
    await r.send('Three.');
    expect(r.opened).toHaveLength(1);
    expect(dividers(r)).toBe(0);
  }, 30_000);

  it('re-announces the mode and names the skills and reference docs the old context had loaded', async () => {
    const r = await rig();
    const at = new Date().toISOString();
    r.record.skills = ['picked-one'];
    r.record.skillUses = [{ at, name: 'picked-one', how: 'picked' }, { at, name: 'conventions', how: 'read' }];
    r.record.modeAnnounced = 'autopilot';
    r.timeline.append(r.record.id, { kind: 'tool', id: 't1', at, callId: 'c1', name: 'view', title: 'view', args: { path: `${dataDir}\\docs\\adr\\0001-queue.md` }, resultText: 'SECRET-DOC-BODY', ok: true });
    r.goCold(120_000, 11 * 60_000);
    await r.send('Add CSV output.');
    expect(r.opened).toHaveLength(2);
    expect(r.record.modeAnnounced).toBe(r.record.mode ?? 'normal');
    expect(r.prompts[1]).not.toContain('Earlier mode instructions no longer apply');
    expect(r.prompts[1]).toContain('Skills loaded earlier');
    expect(r.prompts[1]).toContain('conventions');
    expect(r.prompts[1]).toContain('- docs/adr/0001-queue.md');
    expect(r.prompts[1]).not.toContain('SECRET-DOC-BODY');
    expect(r.prompts[1]).not.toMatch(/Skills loaded earlier[^\n]*picked-one/);
  }, 30_000);

  it('does nothing when switched off, and switches back on', async () => {
    const r = await rig();
    const off = await r.host.configure(r.record.id, { smartCompact: false });
    expect(off.smartCompact).toBe(false);
    r.goCold(500_000, 3_600_000);
    await r.send('Two.');
    expect(r.opened).toHaveLength(1);
    expect((await r.host.configure(r.record.id, { smartCompact: true })).smartCompact).toBe(true);
    await expect(r.host.configure(r.record.id, { smartCompact: 'yes' as never })).rejects.toThrow();
    r.goCold(500_000, 3_600_000);
    await r.send('Three.');
    expect(r.opened).toHaveLength(2);
    expect(dividers(r)).toBe(1);
  }, 30_000);
});
