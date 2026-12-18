import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { Scope, Settings } from '@howlness/protocol';
import { RunManager } from '../src/runs.js';
import type { SessionHost } from '../src/sessions.js';
import { tempDir } from './helpers/tmp.js';

type CreateInput = Parameters<SessionHost['create']>[0];

let scopePath = '';
const created: CreateInput[] = [];

afterEach(() => {
  if (scopePath) fs.rmSync(scopePath, { recursive: true, force: true });
  scopePath = '';
  created.length = 0;
});

const scope = (): Scope => {
  scopePath = tempDir('run-scope-');
  return {
    id: 'scope_run_test', kind: 'folder', label: 'demo', path: scopePath, addedAt: '2026-12-01T00:00:00Z',
  };
};

function manager(settings: Partial<Settings> | null): RunManager {
  const sessions = {
    records: () => [],
    create: async (input: CreateInput) => {
      created.push(input);
      return { record: {} as never, summary: {} as never };
    },
  };
  return new RunManager({ get: () => null } as never, sessions as never, undefined, () => settings as Settings | null);
}

describe('a workspace Run (runbook generator)', () => {
  it('uses the runbook generator setting where it names a model, effort or context size', async () => {
    await manager({ backend: 'openrouter', runbookGenerator: { model: 'gen/model', thinking: 'low', contextLimit: 64_000 } }).rediscover(scope());
    expect(created[0]).toMatchObject({ kind: 'temporary', presetId: 'default', model: 'gen/model', thinking: 'low', contextLimit: 64_000, softContext: true });
    expect(created[0]).not.toHaveProperty('contextTier');
  });

  it('starts on the Defaults for new sessions values for the fields it leaves unset', async () => {
    // No runbook generator saved at all: the effort the Settings picker shows (the default effort) is passed; the model
    // and context size stay with the session host, which starts on the default model and context, else the last used.
    await manager({ backend: 'openrouter', defaultModel: 'user/default-model', defaultThinking: 'high' }).rediscover(scope());
    const plain = created[0]!;
    expect(plain).toMatchObject({ kind: 'temporary', presetId: 'default', thinking: 'high', softContext: true });
    for (const key of ['model', 'contextLimit', 'contextTier'] as const) expect(plain).not.toHaveProperty(key);

    // A generator that names only its model: the effort is still the default effort.
    await manager({ backend: 'openrouter', defaultThinking: 'xhigh', runbookGenerator: { model: 'gen/model' } }).rediscover(scope());
    expect(created[1]).toMatchObject({ model: 'gen/model', thinking: 'xhigh', softContext: true });
  });

  it('uses the runbook generator of the current backend, and never another backend\'s pick', async () => {
    const settings = {
      backend: 'copilot',
      defaultThinking: 'high',
      runbookGenerator: { model: 'openrouter/anthropic/claude-sonnet-5.5', thinking: 'low', contextLimit: 64_000 },
      runbookGenerators: {
        openrouter: { model: 'openrouter/anthropic/claude-sonnet-5.5', thinking: 'low', context: { contextLimit: 64_000 } },
        copilot: { model: 'copilot/gpt-5', thinking: 'high', context: { contextTier: 'long_context' as const } },
      },
    };
    await manager(settings).rediscover(scope());
    expect(created[0]).toMatchObject({ model: 'copilot/gpt-5', thinking: 'high', contextTier: 'long_context', softContext: true });
    expect(created[0]).not.toHaveProperty('contextLimit');

    // A copilot session with only an OpenRouter generator saved ignores it instead of sending its model.
    await manager({ backend: 'copilot', defaultThinking: 'high', runbookGenerator: settings.runbookGenerator }).rediscover(scope());
    expect(created[1]).toMatchObject({ thinking: 'high', softContext: true });
    expect(created[1]).not.toHaveProperty('model');
    expect(created[1]).not.toHaveProperty('contextLimit');
  });
});
