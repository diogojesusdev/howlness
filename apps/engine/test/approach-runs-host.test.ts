import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ApproachRunResult, Scope, TimelineItem } from '@howlness/protocol';
import { BUILTIN_PRESETS } from '../src/config.js';
import { TimelineStore } from '../src/timeline.js';
import { createCustomTools, type ToolHost } from '../src/pi/tools.js';
import { presetToolList } from '../src/sessions.js';
import { tempDir } from './helpers/tmp.js';
import { committedRepo } from './helpers/git-repo.js';
import { exec } from '../src/exec.js';

/**
 * Phase 2 native orchestration runs on a real SessionHost (fake Copilot CLI): participants are quiet child sessions
 * (no sub-agent cards), the run card is a persisted timeline item updated by `timeline.item` events, Stop aborts the
 * participant children and keeps partial results, a session stop does the same, and a restart marks stale runs
 * interrupted.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('approach-host-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

type Host = InstanceType<typeof import('../src/sessions.js').SessionHost>;
type RunItem = Extract<TimelineItem, { kind: 'approach-run' }>;

async function waitFor(check: () => boolean, ms = 6000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

interface RigOptions {
  /** Make the verifier wait until the child is cancelled (for Stop tests). */
  hangVerifier?: boolean;
  /** A real folder path for the scope (defaults to dataDir); use a temp git repo for worktree patterns. */
  scopePath?: string;
}

async function rig(options: RigOptions = {}) {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const scope: Scope = { id: `scope_approach_${Math.random().toString(36).slice(2, 8)}`, kind: 'folder', label: 'approach', path: options.scopePath ?? dataDir, addedAt: '2026-12-01T00:00:00Z' };
  const prompts: Array<{ session: string; text: string }> = [];
  let sessions = 0;
  const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
  const modelAlt = { ...model, id: 'fake-alt', name: 'Fake Alt' };
  const hub = new EventHub();
  const published = vi.spyOn(hub, 'publish');
  const timeline = new TimelineStore();
  const host = new SessionHost({
    hub,
    timeline,
    scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
    settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
    models: { cached: () => [] } as never,
    copilot: {
      ready: async () => true,
      cachedStatus: () => null,
      cachedModels: () => [model, modelAlt],
      listModels: async () => [model, modelAlt],
      findModel: (reference?: string | null) => (String(reference ?? '').includes('fake-alt') ? modelAlt : model),
      defaultModelReference: () => 'copilot/fake-model',
      reopenSession: async (openOptions: { onEvent: (event: unknown) => void }) => {
        sessions += 1;
        const sessionId = `cs-${sessions}`;
        let pendingCancel: (() => void) | null = null;
        let cancelled = false;
        return {
          id: sessionId,
          currentModelId: () => 'fake-model',
          catalog: () => ({ models: [] }),
          contextSelection: () => ({ contextTier: null, contextOptions: [] }),
          prompt: async (text: string) => {
            prompts.push({ session: sessionId, text });
            const reply = (body: string) => {
              if (cancelled) return { stopReason: 'cancelled' };
              openOptions.onEvent({ type: 'text', text: body });
              openOptions.onEvent({ type: 'assistant.end', text: body, final: true });
              return { stopReason: 'end_turn' };
            };
            if (text.includes('You are the builder')) return reply('BUILT the feature in src/a.ts; checks pass');
            if (text.includes('You are the verifier')) {
              if (options.hangVerifier) {
                await new Promise<void>((resolve) => { pendingCancel = resolve; });
                return { stopReason: 'cancelled' };
              }
              return reply('- [high] src/a.ts:12 — edge not handled — add the branch\nVERDICT: APPROVE_WITH_CHANGES');
            }
            return reply('Done.');
          },
          cancel: () => { cancelled = true; pendingCancel?.(); pendingCancel = null; },
          whenIdle: async () => undefined,
          close: () => undefined,
          dispose: () => undefined,
        };
      },
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  const session = await host.create({ scope, title: 'parent', prompt: 'Start.', cwd: options.scopePath ?? dataDir, backend: 'copilot', presetId: 'default', wait: true });
  const id = session.record.id;
  await waitFor(() => host.summary(host.records().find((record) => record.id === id)!).state !== 'running');
  const runItems = (): RunItem[] => host.chat(id).items.filter((item): item is RunItem => item.kind === 'approach-run');
  const timelineEvents = () => published.mock.calls.map(([event]) => event).filter((event) => event.type === 'timeline.item' && event.sessionId === id);
  return { host, scope, id, timeline, prompts, published, runItems, timelineEvents };
}

const builderParams = { pattern: 'builder-verifier', reason: 'The tests can check it', task: 'Add the feature to src/a.ts', files: ['src/a.ts'] };

describe('run_approach on a SessionHost', () => {
  it('runs quiet participant children, records the run card live and persists the final result', async () => {
    const r = await rig();
    const result = await r.host.runApproach(r.id, builderParams);
    expect(result).toContain('Approach run ap_');
    expect(result).toContain('Verdict: APPROVE_WITH_CHANGES');
    expect(result).toContain('BUILT the feature in src/a.ts; checks pass');
    expect(result).toContain('Verifier report:');
    const items = r.runItems();
    expect(items).toHaveLength(1);
    const item = items[0]!;
    expect(item.state).toBe('done');
    expect(item.reason).toBe('The tests can check it');
    expect(item.participants.map((person) => [person.role, person.state])).toEqual([['builder', 'done'], ['verifier', 'done']]);
    expect(item.result).toMatchObject({ pattern: 'builder-verifier', verdict: 'APPROVE_WITH_CHANGES' });
    expect(item.costUsd).toBe(0);
    // The agent's own builder/verifier prompts: separate child sessions, fresh verifier context.
    const builder = r.prompts.find((entry) => entry.text.includes('You are the builder'))!;
    const verifier = r.prompts.find((entry) => entry.text.includes('You are the verifier'))!;
    expect(builder.session).not.toBe(verifier.session);
    expect(verifier.text).toContain('Add the feature to src/a.ts');
    expect(verifier.text).toContain('What the builder reported:\nBUILT the feature in src/a.ts; checks pass');
    expect(verifier.text).not.toContain('You are the builder');
    // Participants are quiet: normal child sessions, but no sub-agent cards, events or meta rows.
    const children = r.host.records().filter((record) => record.parentId === r.id);
    expect(children.map((record) => record.presetId).sort()).toEqual(['code-reviewer', 'developer']);
    const chat = r.host.chat(r.id);
    expect(chat.subagents).toHaveLength(0);
    expect(chat.items.filter((entry) => entry.kind === 'subagent')).toHaveLength(0);
    expect(r.published.mock.calls.map(([event]) => event).filter((event) => event.type === 'subagent.start' || event.type === 'subagent.end')).toHaveLength(0);
    // Live updates went out as timeline.item events for this run.
    const events = r.timelineEvents().filter((event) => event.type === 'timeline.item' && event.item.id === item.id);
    expect(events.length).toBeGreaterThanOrEqual(3);
    expect((events[0] as { item: RunItem }).item.state).toBe('running');
    expect((events.at(-1) as { item: RunItem }).item.state).toBe('done');
  }, 30_000);

  it('stops a running run: aborts its participant children and keeps the partial results', async () => {
    const r = await rig({ hangVerifier: true });
    const running = r.host.runApproach(r.id, builderParams);
    await waitFor(() => r.runItems().some((item) => item.state === 'running' && item.participants.some((person) => person.id === 'verifier' && person.state === 'running')));
    const item = r.runItems().find((entry) => entry.state === 'running')!;
    expect(r.host.stopApproachRun(r.id, item.runId)).toBe(true);
    // Stopping again is harmless (already settling, or already ended).
    const result = await running;
    const finished = r.runItems()[0]!;
    expect(finished.state).toBe('stopped');
    expect(finished.participants.map((person) => [person.id, person.state])).toEqual([['builder', 'done'], ['verifier', 'stopped']]);
    expect(finished.result).toMatchObject({ pattern: 'builder-verifier', verdict: 'UNKNOWN', builderSummary: 'BUILT the feature in src/a.ts; checks pass' });
    expect(result).toContain('was stopped before it finished');
    expect(result).toContain('Partial results:');
    // The verifier child session was aborted, not left running.
    const verifierChild = r.host.records().find((record) => record.parentId === r.id && record.presetId === 'code-reviewer')!;
    expect(verifierChild.state).toBe('interrupted');
  }, 30_000);

  it('stops active runs when the whole session is stopped', async () => {
    const r = await rig({ hangVerifier: true });
    const running = r.host.runApproach(r.id, builderParams);
    await waitFor(() => r.runItems().some((item) => item.state === 'running' && item.participants.some((person) => person.id === 'verifier' && person.state === 'running')));
    await r.host.abort(r.id);
    await running;
    expect(r.runItems()[0]!.state).toBe('stopped');
    expect(r.runItems()[0]!.participants.find((person) => person.id === 'verifier')?.state).toBe('stopped');
  }, 30_000);

  it('refuses an invalid call before making a card', async () => {
    const r = await rig();
    const result = await r.host.runApproach(r.id, { pattern: 'council-of-models' });
    expect(result).toContain('Not started: council-of-models needs a `question`');
    expect(r.runItems()).toHaveLength(0);
  }, 30_000);

  it('refuses a worktree pattern early when the session folder is not a git repository, before making a card', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'approach-not-git-'));
    try {
      const r = await rig({ scopePath: plain });
      const result = await r.host.runApproach(r.id, { pattern: 'best-of-n', task: 'do it', eval: 'true' });
      expect(result).toContain('Not started (best-of-n): this pattern needs a git repository');
      expect(r.runItems()).toHaveLength(0);
      const lanesResult = await r.host.runApproach(r.id, { pattern: 'parallel-lanes', lanes: [{ name: 'a', task: 'x' }, { name: 'b', task: 'y' }] });
      expect(lanesResult).toContain('Not started (parallel-lanes): this pattern needs a git repository');
      expect(r.runItems()).toHaveLength(0);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  }, 30_000);

  it('runs a best-of-n on a real repo, guards a tie as Needs attention, keeps worktrees and records the card live', async () => {
    const dir = tempDir('approach-host-repo-');
    committedRepo(dir, { files: { 'file.txt': 'base\n' } });
    const head = (await exec('git', ['rev-parse', 'HEAD'], { cwd: dir })).stdout.trim();
    const r = await rig({ scopePath: dir });
    const result = await r.host.runApproach(r.id, { pattern: 'best-of-n', task: 'try a change', eval: 'git status --short', attempts: 2, reason: 'Compare attempts' });
    expect(result).toContain('NEEDS ATTENTION');
    expect(result).toContain('tie');
    const items = r.runItems();
    expect(items).toHaveLength(1);
    const item = items[0]!;
    expect(item.state).toBe('attention');
    expect(item.baseCommit).toBe(head);
    expect(item.participants).toHaveLength(2);
    for (const person of item.participants) {
      expect(person.role).toBe('attempt');
      expect(person.worktree).toBeTruthy();
      expect(person.branch).toBeTruthy();
      expect(fs.existsSync(person.worktree!)).toBe(true);
      expect(person.eval?.status).toBe('passed');
    }
    expect(item.result?.apply).toMatchObject({ status: 'guarded', code: 'tie', baseCommit: head });
    // Quiet child sessions ran in their own worktrees, with no sub-agent cards or events.
    const children = r.host.records().filter((record) => record.parentId === r.id);
    expect(children).toHaveLength(2);
    expect(children.map((record) => record.cwd).sort()).toEqual(item.participants.map((person) => person.worktree!).sort());
    expect(children.every((record) => !!record.worktree)).toBe(true);
    expect(r.host.chat(r.id).subagents).toHaveLength(0);
    expect(r.published.mock.calls.map(([event]) => event).filter((event) => event.type === 'subagent.start' || event.type === 'subagent.end')).toHaveLength(0);
    const events = r.timelineEvents().filter((event) => event.type === 'timeline.item' && event.item.id === item.id);
    expect(events.length).toBeGreaterThanOrEqual(3);
    expect((events.at(-1) as { item: RunItem }).item.state).toBe('attention');
    // Persisted: reading the session again still shows the guarded card with its kept worktrees.
    const reread = r.host.chat(r.id).items.find((entry): entry is RunItem => entry.kind === 'approach-run')!;
    expect(reread.state).toBe('attention');
    expect(reread.participants.every((person) => !!person.worktree)).toBe(true);
    // Clean up the kept worktrees/branches and child sessions for the temp repo.
    for (const person of item.participants) await r.host.remove(person.childId!, { system: true });
    for (const person of item.participants) {
      await exec('git', ['worktree', 'remove', '--force', person.worktree!], { cwd: dir });
      await exec('git', ['branch', '-D', person.branch!], { cwd: dir });
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  it('runs a council on the available mock models and returns proposals with their real names and the anonymous tally', async () => {
    const r = await rig();
    const result = await r.host.runApproach(r.id, { pattern: 'council-of-models', question: 'Which API shape?', models: ['copilot/fake-model', 'copilot/fake-alt'] });
    // The fake CLI replies "Done." to both proposers and voters: proposals exist, but no vote parses.
    expect(result).toContain('Approach run ap_');
    expect(result).toContain('Proposals (2):');
    expect(result).toContain('[A] copilot/fake-model');
    expect(result).toContain('[B] copilot/fake-alt');
    const item = r.runItems()[0]!;
    expect(item.state).toBe('done');
    expect(item.result?.pattern).toBe('council-of-models');
    const proposals = (item.result as Extract<ApproachRunResult, { pattern: 'council-of-models' }>).proposals ?? [];
    expect(proposals.map((proposal) => [proposal.label, proposal.model])).toEqual([['A', 'copilot/fake-model'], ['B', 'copilot/fake-alt']]);
    expect(item.participants).toHaveLength(4);
  }, 30_000);
});

describe('a restart settles a running approach run', () => {
  it('marks it interrupted with its participants and partial result kept', async () => {
    const { SessionHost } = await import('../src/sessions.js');
    const { EventHub } = await import('../src/ws.js');
    const scope: Scope = { id: 'scope_approach_restart', kind: 'folder', label: 'restart', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
    const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
    const make = () => new SessionHost({
      hub: new EventHub(),
      timeline: new TimelineStore(),
      scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
      settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
      models: { cached: () => [] } as never,
      copilot: {
        ready: async () => true, cachedStatus: () => null, cachedModels: () => [model], findModel: () => model,
        defaultModelReference: () => 'copilot/fake-model',
        reopenSession: async (openOptions: { onEvent: (event: unknown) => void }) => ({
          id: 'copilot-restart', currentModelId: () => 'fake-model', catalog: () => ({ models: [] }), contextSelection: () => ({ contextTier: null, contextOptions: [] }),
          prompt: async () => { openOptions.onEvent({ type: 'text', text: 'Started.' }); openOptions.onEvent({ type: 'assistant.end', text: 'Started.', final: true }); return { stopReason: 'end_turn' }; },
          cancel: () => undefined, whenIdle: async () => undefined, close: () => undefined, dispose: () => undefined,
        }),
        closeSession: async () => undefined, deleteSession: async () => undefined,
      } as never,
      attachments: { textOf: async () => null } as never,
      secrets: { names: () => [] } as never,
    });
    const first = make();
    const session = await first.create({ scope, title: 'parent', prompt: 'Start.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    const id = session.record.id;
    await waitFor(() => first.summary(first.records().find((record) => record.id === id)!).state !== 'running');
    await new Promise((resolve) => setTimeout(resolve, 400));
    const at = '2026-12-19T09:00:00.000Z';
    const runningItem: RunItem = {
      kind: 'approach-run', id: 'ap_stale', at, runId: 'ap_stale', pattern: 'builder-verifier', state: 'running', startedAt: at,
      participants: [{ id: 'builder', role: 'builder', label: 'Builder', state: 'running' }, { id: 'verifier', role: 'verifier', label: 'Verifier', state: 'done', summary: 'VERDICT: APPROVE' }],
    };
    const timeline = new TimelineStore();
    timeline.append(id, runningItem);
    timeline.flush();
    const restarted = make();
    const item = restarted.chat(id).items.find((entry): entry is RunItem => entry.kind === 'approach-run')!;
    expect(item.state).toBe('interrupted');
    expect(item.endedAt).toBeTruthy();
    expect(item.error).toMatch(/app stopped/);
    expect(item.participants.map((person) => person.state)).toEqual(['interrupted', 'done']);
  }, 30_000);
});

describe('run_approach tool exposure', () => {
  const baseHost = (): ToolHost => ({
    askUser: async () => ({ text: 'yes', images: [] }),
    askSecret: async () => ({ text: '' }),
    suggestNextSteps: () => undefined,
    linkSessions: () => undefined,
    spawnSubagent: async () => ({ childId: 'child', ok: true, text: 'done' }),
  });

  it('is offered only when the session can run it, and its schema lists the five native patterns', async () => {
    expect(createCustomTools(baseHost()).some((tool) => tool.name === 'run_approach')).toBe(false);
    const calls: unknown[] = [];
    const tools = createCustomTools({ ...baseHost(), runApproach: async (input) => { calls.push(input); return 'Approach run ap_1 finished.'; } });
    const tool = tools.find((entry) => entry.name === 'run_approach')!;
    expect(tool.parameters.properties.pattern.enum).toEqual(['builder-verifier', 'parallel-lanes', 'best-of-n', 'council-of-models', 'specialist-reviewers']);
    expect(tool.parameters.properties.attempts).toBeTruthy();
    expect(tool.parameters.properties.eval).toBeTruthy();
    expect(tool.parameters.properties.lanes).toBeTruthy();
    expect(tool.description).toContain('builder-verifier');
    expect(tool.description).toContain('Stop');
    const result = await tool.execute('c', { pattern: 'builder-verifier', task: 'x' });
    expect(calls).toEqual([{ pattern: 'builder-verifier', task: 'x' }]);
    const content = (result as { content?: Array<{ text?: string }> }).content ?? [];
    expect(content.map((part) => part.text ?? '').join('\\n')).toBe('Approach run ap_1 finished.');
  });

  it('is in a preset only where task is, and not in the read-only preset', () => {
    const taskPreset = presetToolList({ id: 'p', name: 'P', description: '', builtin: false, tools: ['read', 'task'] }, true);
    expect(taskPreset).toContain('task');
    expect(taskPreset).toContain('run_approach');
    const noTask = presetToolList({ id: 'p', name: 'P', description: '', builtin: false, tools: ['read'] }, true);
    expect(noTask).not.toContain('run_approach');
    const everyone = presetToolList(BUILTIN_PRESETS.find((preset) => preset.id === 'default')!, true);
    expect(everyone).toBeUndefined();
    const readOnly = presetToolList(BUILTIN_PRESETS.find((preset) => preset.id === 'read-only')!, true);
    expect(readOnly).not.toContain('task');
    expect(readOnly).not.toContain('run_approach');
  });
});
