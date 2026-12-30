import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Scope, TimelineItem } from '@howlness/protocol';
import { TimelineStore } from '../src/timeline.js';
import { tempDir } from './helpers/tmp.js';

/**
 * A model often writes its whole answer, calls suggest_next_steps, and then writes the same answer again after the
 * tool returns — sometimes word for word, sometimes with a typo fixed. The turn keeps one answer row, with the latest
 * wording, instead of showing the reply twice; a short recap or an answer written after real work still gets its own
 * row.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('repeated-reply-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function waitFor(check: () => boolean, ms = 20_000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

const ANSWER = 'Yes — as the record, ADRs are the right fit for howlness. But the record alone will not prevent bad '
  + 'prompts from undoing decisions; what prevents it is what howlness already works: a rule at the start of work to '
  + 'check the decisions, and the habit of writing one when a decision is made.';
const TYPO = ANSWER.replace('what prevents it is', 'what prevents it si');
const RESTATED = 'Yes — as a record, ADRs suit howlness well. But the record alone will not stop bad prompts from undoing decisions; what stops it is what howlness already does: a rule when work starts to check decisions, and the habit of writing one whenever a decision is made.';

async function rig() {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const scope: Scope = { id: `scope_repeat_${Math.random().toString(36).slice(2, 8)}`, kind: 'folder', label: 'repeat', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
  let emit: (event: unknown) => void = () => undefined;
  let during: (() => Promise<void>) | null = null;
  const fakeSession = {
    id: 'copilot-session-repeat',
    currentModelId: () => 'fake-model',
    catalog: () => ({ models: [] }),
    contextSelection: () => ({ contextTier: null, contextOptions: [] }),
    prompt: async () => {
      const run = during;
      during = null;
      if (run) await run();
      return { stopReason: 'end_turn' };
    },
    cancel: () => undefined,
    whenIdle: async () => undefined,
    close: () => undefined,
    dispose: () => undefined,
  };
  const model = { provider: 'copilot', id: 'fake-model', name: 'Fake', contextWindow: 1000, maxTokens: null, reasoning: false, thinkingLevels: [], pricing: null };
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
      cachedModels: () => [model],
      findModel: () => model,
      defaultModelReference: () => 'copilot/fake-model',
      reopenSession: async (options: { onEvent: (event: unknown) => void }) => ({
        ...fakeSession,
        prompt: () => {
          emit = options.onEvent;
          return fakeSession.prompt();
        },
      }),
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  const session = await host.create({ scope, title: 'repeat', prompt: 'Start.', cwd: dataDir, backend: 'copilot', presetId: 'default', wait: true });
  const id = session.record.id;
  const replies = (): Array<Extract<TimelineItem, { kind: 'assistant' }>> =>
    timeline.list(id).filter((item): item is Extract<TimelineItem, { kind: 'assistant' }> => item.kind === 'assistant');
  const publishedEvents = () => published.mock.calls.map(([event]) => event);
  const endings = () => publishedEvents().filter((event) => event.type === 'message.end' && event.sessionId === id);
  const say = async (text: string, run: () => Promise<void>) => {
    during = run;
    await host.message(id, text, []);
    await waitFor(() => host.summary(host.records().find((record) => record.id === id)!).state !== 'running');
  };
  /** One finished assistant message in the fake CLI: its text streamed, then ended. */
  const reply = (text: string, final: boolean) => {
    emit({ type: 'text', text });
    emit({ type: 'assistant.end', text, final });
  };
  /** The CLI's own call to the engine's suggest_next_steps over MCP. */
  const nextSteps = async () => {
    const callId = `call_next_${Math.random().toString(36).slice(2, 6)}`;
    emit({ type: 'tool.start', callId, name: 'mcp__howlness__suggest_next_steps', title: 'suggest_next_steps', args: { steps: [] } });
    const result = await host.copilotMcpTools(id).call('suggest_next_steps', { steps: [] });
    emit({ type: 'tool.end', callId, ok: true, resultText: 'ok' });
    return JSON.stringify(result);
  };
  /** The CLI's own lookup of a deferred tool: not work, so the reply before it stays the turn's answer. */
  const lookup = () => {
    const callId = `call_find_${Math.random().toString(36).slice(2, 6)}`;
    emit({ type: 'tool.start', callId, name: 'tool_search_tool', title: 'tool_search_tool', args: { pattern: 'suggest_next_steps' } });
    emit({ type: 'tool.end', callId, ok: true, resultText: 'ok' });
  };
  /** A real tool the agent ran, in the CLI's event shape. */
  const realTool = (name = 'bash') => {
    const callId = `call_work_${Math.random().toString(36).slice(2, 6)}`;
    emit({ type: 'tool.start', callId, name, title: name, args: {} });
    emit({ type: 'tool.end', callId, ok: true, resultText: 'ok' });
  };
  return { host, id, timeline, publishedEvents, replies, endings, say, reply, nextSteps, realTool, lookup };
}

describe('a reply written twice in one turn', () => {
  it('keeps one answer row with the latest wording when it repeats after suggest_next_steps', async () => {
    const r = await rig();
    await r.say('Do ADRs help?', async () => {
      r.reply(TYPO, false);
      await r.nextSteps();
      r.reply(ANSWER, true);
    });
    const replies = r.replies();
    expect(replies).toHaveLength(1);
    expect(replies[0]!.text).toBe(ANSWER);
    const ends = r.endings();
    expect(ends).toHaveLength(2);
    const first = ends[0] as { text: string; itemId: string };
    const second = ends[1] as { text: string; itemId?: string };
    expect(first.text).toBe(TYPO);
    expect(replies[0]!.id).toBe(first.itemId);
    // The repeat cleared the provisional stream instead of publishing a second item.
    expect(second.text).toBe('');
    const updated = r.publishedEvents().find((event) => event.type === 'timeline.item' && event.sessionId === r.id && event.item.id === first.itemId);
    expect(updated).toMatchObject({ item: { kind: 'assistant', text: ANSWER } });
  }, 30_000);

  it('keeps one answer row when the repeat is word for word', async () => {
    const r = await rig();
    await r.say('Do ADRs help?', async () => {
      r.reply(ANSWER, false);
      await r.nextSteps();
      r.reply(ANSWER, true);
    });
    expect(r.replies().map((item) => item.text)).toEqual([ANSWER]);
    expect(r.endings().at(-1)).toMatchObject({ text: '' });
  }, 30_000);

  it('keeps one answer row with the latest wording when the model restates the answer in different words', async () => {
    const r = await rig();
    await r.say('Do ADRs help?', async () => {
      r.reply(ANSWER, false);
      await r.nextSteps();
      r.reply(RESTATED, true);
    });
    const replies = r.replies();
    expect(replies).toHaveLength(1);
    expect(replies[0]!.text).toBe(RESTATED);
    expect(r.endings().at(-1)).toMatchObject({ text: '' });
  }, 30_000);

  it('keeps a short recap after suggest_next_steps as its own row', async () => {
    const r = await rig();
    await r.say('Do ADRs help?', async () => {
      r.reply(ANSWER, false);
      await r.nextSteps();
      r.reply('Want me to set up the first few?', true);
    });
    expect(r.replies().map((item) => item.text)).toEqual([ANSWER, 'Want me to set up the first few?']);
  }, 30_000);

  it('publishes the final answer after real work even when it repeats the commentary before the tool', async () => {
    const r = await rig();
    await r.say('Do ADRs help?', async () => {
      r.reply(ANSWER, false);
      r.realTool();
      await r.nextSteps();
      r.reply(ANSWER, true);
    });
    expect(r.replies().map((item) => item.text)).toEqual([ANSWER, ANSWER]);
  }, 30_000);

  it('keeps one answer row when the CLI looks the tool up between the reply and the call', async () => {
    const r = await rig();
    await r.say('Do ADRs help?', async () => {
      r.reply(TYPO, false);
      r.lookup();
      await r.nextSteps();
      r.reply(ANSWER, true);
    });
    expect(r.replies().map((item) => item.text)).toEqual([ANSWER]);
  }, 30_000);
});

describe('a finished answer written before suggest_next_steps', () => {
  const FULL = 'LANDED\n\n- The pin now shows on plugin skills.\n- Nothing else changed.\n\n```howl-details\ntitle: Technical details\n---\n- Checked with unit tests.\n```';

  it('stands: the call says so, the quiet final adds no row and nothing is asked again', async () => {
    const r = await rig();
    let result = '';
    await r.say('Land it.', async () => {
      r.reply(FULL, false);
      r.lookup();
      result = await r.nextSteps();
      r.reply('NO_REPLY', true);
    });
    expect(result).toContain('Your reply above stands');
    expect(r.replies().map((item) => item.text)).toEqual([FULL]);
    expect(r.timeline.list(r.id).filter((item) => item.kind === 'user').map((item) => item.from)).not.toContain('internal');
    expect(r.host.records().find((record) => record.id === r.id)?.lastResult).toContain('LANDED');
  }, 30_000);

  it('is still owed after a short note or after real work', async () => {
    const r = await rig();
    let note = '';
    let afterWork = '';
    await r.say('Do it.', async () => {
      r.reply('Checking the notes now.', false);
      note = await r.nextSteps();
      r.reply(FULL, true);
    });
    await r.say('Again.', async () => {
      r.reply(FULL, false);
      r.realTool();
      afterWork = await r.nextSteps();
      r.reply(FULL, true);
    });
    expect(note).toContain('write your complete final reply');
    expect(afterWork).toContain('write your complete final reply');
  }, 30_000);
});

describe('isCompleteAnswer', () => {
  it('tells a finished answer from a short note', async () => {
    const { isCompleteAnswer } = await import('../src/sessions.js');
    expect(isCompleteAnswer('Now I will run the tests.')).toBe(false);
    expect(isCompleteAnswer('NO_REPLY')).toBe(false);
    expect(isCompleteAnswer('LANDED')).toBe(true);
    expect(isCompleteAnswer('Done.\n\n```howl-details\ntitle: x\n---\n- y\n```')).toBe(true);
    expect(isCompleteAnswer(ANSWER)).toBe(false);
    expect(isCompleteAnswer(`${ANSWER}\n\n${ANSWER}\n\n${ANSWER}`)).toBe(true);
    expect(isCompleteAnswer(`First paragraph of the answer, long enough to count. ${'x'.repeat(160)}\n\nSecond paragraph.\n\nThird paragraph.`)).toBe(true);
  });
});
