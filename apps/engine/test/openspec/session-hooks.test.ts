import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { tempDir } from '../helpers/tmp.js';

/**
 * The generic session hooks feature modules use (OpenSpec): an optional tag on
 * the session record, and prompt contributors. Checked on the Copilot CLI
 * backend with a fake CLI session, because there the contributed text has no
 * system prompt to go into and is sent before the first turn instead.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('session-hooks-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('SessionHost hooks', () => {
  it('stores the openspec tag and sends contributed prompt text before the first Copilot turn only', async () => {
    const { SessionHost } = await import('../../src/sessions.js');
    const { EventHub } = await import('../../src/ws.js');
    const scope: Scope = { id: 'scope_hooks', kind: 'folder', label: 'hooks', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
    const prompts: string[] = [];
    const fakeSession = {
      id: 'copilot-session-1',
      currentModelId: () => 'fake-model',
      catalog: () => ({ models: [] }),
      contextSelection: () => ({ contextTier: null, contextOptions: [] }),
      prompt: async (text: string) => {
        prompts.push(text);
        return { stopReason: 'end_turn' };
      },
      cancel: () => undefined,
      whenIdle: async () => undefined,
      close: () => undefined,
      dispose: () => undefined,
    };
    const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
    const host = new SessionHost({
      hub: new EventHub(),
      timeline: { append: () => undefined, list: () => [], replace: () => undefined, read: () => [], remove: () => undefined, clear: () => undefined } as never,
      scopes: { get: (id: string) => (id === scope.id ? scope : null) } as never,
      settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
      models: {} as never,
      copilot: {
        ready: async () => true,
        cachedStatus: () => null,
        findModel: () => model,
        defaultModelReference: () => 'copilot/fake-model',
        reopenSession: async () => fakeSession,
        closeSession: async () => undefined,
        deleteSession: async () => undefined,
      } as never,
      attachments: { textOf: async () => null } as never,
      secrets: { names: () => [] } as never,
    });
    const seen: string[] = [];
    const drop = host.addPromptContributor(({ record, scope: found }) => {
      seen.push(`${record.id}:${found?.id}`);
      return record.openspec ? `Change ${record.openspec.change}, stage ${record.openspec.stage}.` : null;
    });

    const created = await host.create({
      scope, title: 'Apply · demo', prompt: 'Do the work.', cwd: dataDir, backend: 'copilot', presetId: 'default',
      openspec: { change: 'demo', stage: 'Apply' }, wait: true,
    });
    await created.settled;
    expect(created.summary.openspec).toEqual({ change: 'demo', stage: 'Apply' });
    expect(host.record(created.record.id)?.openspec).toEqual({ change: 'demo', stage: 'Apply' });
    expect(seen).toEqual([`${created.record.id}:${scope.id}`]);
    expect(prompts[0]).toMatch(/<harness_instructions>[\s\S]*Change demo, stage Apply\.\n<\/harness_instructions>[\s\S]*Do the work\.$/);
    expect(prompts[0]).toContain('How to work:');
    // The default preset prompt still comes first.
    expect(prompts[0]!.indexOf('desktop harness')).toBeLessThan(prompts[0]!.indexOf('Change demo'));

    await host.message(created.record.id, 'Next step.');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(prompts[1]).not.toMatch(/Change demo/);

    // Untagged sessions carry no tag; a removed contributor is not called again.
    drop();
    const plain = await host.create({ scope, title: 'plain', prompt: 'Hi.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    await plain.settled;
    expect('openspec' in plain.summary).toBe(false);
    expect(seen).toHaveLength(1);

    // A remove listener hears about a session while it is still in the scope's list, on a cleared history and on a deletion.
    const removedSeen: string[] = [];
    const dropRemove = host.addRemoveListener((removed, all, reason) => removedSeen.push(`${removed.id}:${reason}:${all.some((item) => item.id === removed.id)}`));
    await host.clearHistory(created.record.id);
    expect(removedSeen).toEqual([`${created.record.id}:cleared:true`]);
    await host.remove(created.record.id);
    expect(removedSeen).toEqual([`${created.record.id}:cleared:true`, `${created.record.id}:deleted:true`]);
    dropRemove();
    await host.remove(plain.record.id);
    expect(removedSeen).toHaveLength(2);
    await host.dispose();
  }, 60_000);

  it('merges tool-host contributions per session: null adds nothing, later wins, a throwing one is skipped', async () => {
    const { collectToolHostExtensions } = await import('../../src/sessions.js');
    const scope: Scope = { id: 'scope_tools', kind: 'folder', label: 'tools', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
    const bridge = (change: string) => ({ change, stages: ['Review'], status: async () => 'digest', runStage: async () => 'started' });
    const first = bridge('one');
    const second = bridge('two');
    const record = { id: 'r1', scopeId: scope.id, openspec: { change: 'demo', stage: null } } as never;
    const plain = { id: 'r2', scopeId: scope.id } as never;
    const contributors = [
      ({ record: item }: { record: { openspec?: unknown } }) => (item.openspec ? { openspec: first } : null),
      () => {
        throw new Error('broken');
      },
      ({ record: item, scope: found }: { record: { openspec?: unknown }; scope: Scope | null }) => (item.openspec && found ? { openspec: second } : undefined),
    ];
    expect(collectToolHostExtensions(contributors as never, { record, scope }).openspec).toBe(second);
    expect(collectToolHostExtensions(contributors as never, { record, scope: null }).openspec).toBe(first);
    expect(collectToolHostExtensions(contributors as never, { record: plain, scope })).toEqual({});
    expect(collectToolHostExtensions([], { record, scope })).toEqual({});
  });
});
