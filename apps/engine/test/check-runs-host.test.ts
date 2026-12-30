import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scope, TimelineItem } from '@howlness/protocol';
import { TimelineStore } from '../src/timeline.js';
import { tempDir } from './helpers/tmp.js';

let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('checks-host-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

type CheckRunItem = Extract<TimelineItem, { kind: 'check-run' }>;

async function waitFor(check: () => boolean, timeout = 20_000): Promise<void> {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error('Timed out waiting for the checks run.');
}

describe('background checks on a SessionHost', () => {
  it('keeps running after the MCP request aborts and returns the complete report by run id', async () => {
    const { SessionHost } = await import('../src/sessions.js');
    const { EventHub } = await import('../src/ws.js');
    const scope: Scope = { id: 'scope_checks', kind: 'folder', label: 'checks', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
    const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
    let sessions = 0;
    let releaseCheck: (() => void) | null = null;
    const host = new SessionHost({
      hub: new EventHub(),
      timeline: new TimelineStore(),
      scopes: { get: (id: string) => id === scope.id ? scope : null } as never,
      settings: { get: () => ({ backend: 'copilot', defaultPresetId: null, defaultModel: null, defaultThinking: 'medium', approvalPolicy: { mode: 'ask', denyPatterns: [], alwaysAllow: [] } }), save: () => ({}) } as never,
      models: { cached: () => [] } as never,
      copilot: {
        ready: async () => true,
        cachedStatus: () => null,
        cachedModels: () => [model],
        listModels: async () => [model],
        findModel: () => model,
        defaultModelReference: () => 'copilot/fake-model',
        reopenSession: async (openOptions: { onEvent: (event: unknown) => void }) => {
          sessions += 1;
          const sessionId = `cs-${sessions}`;
          let cancelled = false;
          return {
            id: sessionId,
            currentModelId: () => 'fake-model',
            catalog: () => ({ models: [] }),
            contextSelection: () => ({ contextTier: null, contextOptions: [] }),
            prompt: async (text: string) => {
              const reply = (body: string) => {
                if (cancelled) return { stopReason: 'cancelled' };
                openOptions.onEvent({ type: 'text', text: body });
                openOptions.onEvent({ type: 'assistant.end', text: body, final: true });
                return { stopReason: 'end_turn' };
              };
              if (text.includes('What to check:')) {
                await new Promise<void>((resolve) => { releaseCheck = resolve; });
                return reply('STATUS: PASS\nSUMMARY: clean');
              }
              return reply('Done.');
            },
            cancel: () => { cancelled = true; releaseCheck?.(); releaseCheck = null; },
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
    const created = await host.create({ scope, title: 'parent', prompt: 'Start.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
    const sessionId = created.record.id;
    await waitFor(() => host.summary(host.records().find((record) => record.id === sessionId)!).state !== 'running');
    const runItem = () => host.chat(sessionId).items.find((item): item is CheckRunItem => item.kind === 'check-run');
    const request = new AbortController();

    try {
      const started = await host.runChecks(sessionId, { checks: ['code-review'], target: 'test branch' }, request.signal);
      const runId = /Checks run (ck_[\w-]+) started/.exec(started)?.[1];
      expect(runId).toBeTruthy();
      expect(started).toContain('check_run_status');
      await waitFor(() => runItem()?.checks[0]?.state === 'running');

      request.abort();
      expect(host.checkRunStatus(sessionId, runId!)).toContain('is running');
      releaseCheck?.();
      releaseCheck = null;

      await waitFor(() => runItem()?.state !== 'running');
      expect(runItem()?.state).toBe('done');
      const status = host.checkRunStatus(sessionId, runId!);
      expect(status).toContain('is done');
      expect(status).toContain('Code review');
      expect(status).toContain('clean');
      expect(host.stopCheckRun(sessionId, runId!)).toBe(false);

      const stopped = await host.runChecks(sessionId, { checks: ['code-review'], target: 'stop test' });
      const stoppedId = /Checks run (ck_[\w-]+) started/.exec(stopped)?.[1];
      expect(stoppedId).toBeTruthy();
      await waitFor(() => host.chat(sessionId).items.some((item) => item.kind === 'check-run' && item.runId === stoppedId && item.checks[0]?.state === 'running'));
      expect(host.stopCheckRun(sessionId, stoppedId!)).toBe(true);
      await waitFor(() => host.chat(sessionId).items.some((item) => item.kind === 'check-run' && item.runId === stoppedId && item.state !== 'running'));
      const stoppedStatus = host.checkRunStatus(sessionId, stoppedId!);
      expect(stoppedStatus).toContain(`Checks run ${stoppedId} is stopped`);
      expect(stoppedStatus).toContain('Combined report');
    } finally {
      releaseCheck?.();
    }
  });
});
