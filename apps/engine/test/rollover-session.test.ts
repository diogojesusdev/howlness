import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { TimelineStore } from '../src/timeline.js';
import * as copilotCredits from '../src/copilot/credits.js';
import { tempDir } from './helpers/tmp.js';

/**
 * Smart compact (ADR-0096) end to end against a fake Copilot CLI: a large session that has been idle starts its next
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
  const midTurn: { run?: () => Promise<void> } = {};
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
            await midTurn.run?.();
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
  return { host, timeline, record, prompts, opened, closed, midTurn, goCold, send, fire: (event: unknown) => emit(event) };
}

const dividers = (r: Awaited<ReturnType<typeof rig>>): number => r.timeline.list(r.record.id).filter((item) => item.kind === 'compaction' && item.rollover).length;

const RULE = 'Always write the changelog entry before the commit.';
const writeSkill = (name: string): void => {
  const file = `${dataDir}/.github/skills/${name}/SKILL.md`;
  fs.mkdirSync(`${dataDir}/.github/skills/${name}`, { recursive: true });
  fs.writeFileSync(file, `---\nname: ${name}\ndescription: ${name} rules\n---\n\n# ${name}\n\n${RULE}\n`, 'utf8');
};
const pin = async (r: Awaited<ReturnType<typeof rig>>, args: Record<string, unknown>): Promise<string> =>
  (await r.host.copilotMcpTools(r.record.id).call('pin_skill', args)) as string;
const blocks = (prompt: string): number => (prompt.match(/<persistent_skills>/g) ?? []).length;

describe('Smart compact before a prompt', () => {
  it('counts Copilot spend once even when a session summary reads it first', async () => {
    let credits = 0;
    const readCredits = vi.spyOn(copilotCredits, 'readSessionCredits').mockImplementation(() => credits);
    const r = await rig();
    try {
      r.midTurn.run = async () => {
        credits = 3;
        r.host.summary(r.record);
      };
      await r.send('Do more work.');
      await vi.waitFor(() => expect(r.host.todaySpend()).toEqual({ usd: 0, credits: 3 }));
      expect(r.host.todaySpendByBackend()).toEqual({ copilot: { usd: 0, credits: 3 } });
      r.host.summary(r.record);
      expect(r.host.todaySpend()).toEqual({ usd: 0, credits: 3 });
      await vi.waitFor(() => expect(r.host.summary(r.record).state).toBe('idle'));
      await r.host.clearHistory(r.record.id);
      expect(r.host.todaySpend()).toEqual({ usd: 0, credits: 3 });
      await r.host.remove(r.record.id);
      expect(r.host.todaySpend()).toEqual({ usd: 0, credits: 3 });
      expect(r.host.todaySpendByBackend()).toEqual({ copilot: { usd: 0, credits: 3 } });
    } finally {
      await r.host.dispose();
      readCredits.mockRestore();
    }
  }, 30_000);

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
    r.record.skillUses = [{ at, name: 'picked-one', how: 'picked' }, { at, name: 'gone-skill', how: 'read' }];
    r.record.modeAnnounced = 'autopilot';
    r.timeline.append(r.record.id, { kind: 'tool', id: 't1', at, callId: 'c1', name: 'view', title: 'view', args: { path: `${dataDir}\\docs\\adr\\0001-queue.md` }, resultText: 'SECRET-DOC-BODY', ok: true });
    r.goCold(120_000, 11 * 60_000);
    await r.send('Add CSV output.');
    expect(r.opened).toHaveLength(2);
    expect(r.record.modeAnnounced).toBe(r.record.mode ?? 'normal');
    expect(r.prompts[1]).not.toContain('Earlier mode instructions no longer apply');
    expect(r.prompts[1]).toContain('Skills loaded earlier');
    expect(r.prompts[1]).toContain('gone-skill');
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

describe('persistent skills (pin_skill)', () => {
  it('pins and unpins a skill, and refuses one that is unknown or already picked', async () => {
    writeSkill('conventions');
    writeSkill('picked-skill');
    const r = await rig();
    const pinned = await pin(r, { name: 'conventions' });
    expect(pinned).toContain(RULE);
    expect(pinned).toContain('word for word');
    expect(r.record.pinnedSkills).toEqual(['conventions']);
    expect(r.record.skillUses?.some((use) => use.name === 'conventions')).toBe(true);
    await expect(pin(r, { name: 'no-such-skill' })).rejects.toThrow(/no skill named "no-such-skill".*conventions/);
    r.record.skills = ['picked-skill'];
    expect(await pin(r, { name: 'picked-skill' })).toContain('nothing to pin');
    expect(r.record.pinnedSkills).toEqual(['conventions']);
    expect(await pin(r, { name: 'conventions', persistent: false })).toContain('no longer persistent');
    expect(r.record.pinnedSkills).toBeUndefined();
  }, 30_000);

  it('repeats a pinned skill word for word once after a compaction, not on every turn', async () => {
    writeSkill('conventions');
    const r = await rig();
    await pin(r, { name: 'conventions' });
    await r.send('Two.');
    expect(blocks(r.prompts[1])).toBe(0);
    r.fire({ type: 'compaction' });
    await r.send('Three.');
    expect(blocks(r.prompts[2])).toBe(1);
    expect(r.prompts[2]).toContain('persistent="true"');
    expect(r.prompts[2]).toContain(RULE);
    await r.send('Four.');
    expect(blocks(r.prompts[3])).toBe(0);
  }, 30_000);

  it('repeats it after a Smart compact rollover, and the recap does not ask for it again', async () => {
    writeSkill('conventions');
    const r = await rig();
    await pin(r, { name: 'conventions' });
    r.goCold(120_000, 11 * 60_000);
    await r.send('Add CSV output.');
    expect(r.opened).toHaveLength(2);
    expect(blocks(r.prompts[1])).toBe(1);
    expect(r.prompts[1]).toContain(RULE);
    expect(r.prompts[1]).not.toMatch(/Skills loaded earlier[^\n]*conventions/);
    await r.send('Again.');
    expect(blocks(r.prompts[2])).toBe(0);
  }, 30_000);

  it('sends a picked skill once per context, and a skill it read comes back by itself', async () => {
    writeSkill('conventions');
    writeSkill('was-read');
    const r = await rig();
    r.record.skills = ['conventions'];
    await r.send('Two.');
    expect(r.prompts[1]).toContain('<skill name="conventions"');
    await r.send('Three.');
    expect(r.prompts[2]).not.toContain('<skill name="conventions"');
    expect(r.prompts[2]).toContain('<skills_in_force>conventions');
    r.record.skillUses = [...(r.record.skillUses ?? []), { at: new Date().toISOString(), name: 'was-read', how: 'read' }];
    r.goCold(120_000, 11 * 60_000);
    await r.send('Four.');
    expect(r.prompts[3]).toContain('<skill name="conventions"');
    expect(r.prompts[3]).toMatch(/<restored_skills>[\s\S]*<skill name="was-read"/);
    expect(r.prompts[3]).not.toContain('Skills loaded earlier');
  }, 30_000);

  it('gives the skills back during the turn, with the first result of our own tools after a compaction', async () => {
    writeSkill('conventions');
    const r = await rig();
    await pin(r, { name: 'conventions' });
    const results: string[] = [];
    r.midTurn.run = async () => {
      r.midTurn.run = undefined;
      r.fire({ type: 'compaction' });
      const todo = async () => String(await r.host.copilotMcpTools(r.record.id).call('todo_write', { todos: [{ content: 'Go on' }], notes: 'Kafka it is.' }));
      results.push(await todo(), await todo());
    };
    await r.send('Two.');
    await vi.waitFor(() => expect(results).toHaveLength(2));
    expect(blocks(results[0]!)).toBe(1);
    expect(results[0]).toContain(RULE);
    expect(blocks(results[1]!)).toBe(0);
    await r.send('Three.');
    expect(blocks(r.prompts[2])).toBe(0);
    // The working notes come with a fresh context.
    r.goCold(120_000, 11 * 60_000);
    await r.send('Four.');
    expect(r.prompts[3]).toContain('Kafka it is.');
    expect(blocks(r.prompts[3])).toBe(1);
  }, 30_000);

  it('does not repeat a skill that every prompt already carries', async () => {
    writeSkill('conventions');
    const r = await rig();
    r.record.skills = ['conventions'];
    r.record.pinnedSkills = ['conventions'];
    r.fire({ type: 'compaction' });
    await r.send('Two.');
    expect(blocks(r.prompts[1])).toBe(0);
    expect(r.prompts[1].match(/<skill name="conventions"/g)).toHaveLength(1);
  }, 30_000);

  it('persists a skill the user marked persistent only once the session has read it', async () => {
    writeSkill('conventions');
    writeSkill('unread-rules');
    const { setSkillPersistent } = await import('../src/resource-state.js');
    const { invalidateSkills } = await import('../src/skills.js');
    setSkillPersistent('project', ['conventions', 'unread-rules'], true);
    invalidateSkills();
    try {
      const r = await rig();
      r.record.skillUses = [{ at: new Date().toISOString(), name: 'conventions', how: 'read' }];
      await r.send('Two.');
      expect(blocks(r.prompts[1])).toBe(0);
      r.fire({ type: 'compaction' });
      await r.send('Three.');
      expect(r.prompts[2]).toContain('name="conventions"');
      expect(r.prompts[2]).not.toContain('name="unread-rules"');
      // This session opted out of it: reading it again does not bring it back.
      await pin(r, { name: 'conventions', persistent: false });
      r.fire({ type: 'compaction' });
      await r.send('Four.');
      expect(blocks(r.prompts[3])).toBe(0);
    } finally {
      setSkillPersistent('project', ['conventions', 'unread-rules'], false);
      invalidateSkills();
    }
  }, 30_000);
});
