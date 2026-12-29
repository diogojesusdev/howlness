import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { TimelineStore } from '../src/timeline.js';
import { tempDir } from './helpers/tmp.js';

/**
 * The stale-plan backstop at the end of a turn: a turn that did work a plan should describe (it delegated, or ran several
 * tools) while the plan it shows the user was empty, or finished, gets one follow-up asking for set_goal and todo_write —
 * once per prompt, never for a preset without the plan tools, never after a stopped turn.
 *
 * The fake Copilot session lets a test script what happens inside a turn: tool events, host tools called over MCP, and
 * a stop that arrives mid-turn.
 */
let dataDir = '';
let previous: string | undefined;

beforeAll(() => {
  dataDir = tempDir('plan-staleness-');
  previous = process.env.HOWLNESS_DATA_DIR;
  process.env.HOWLNESS_DATA_DIR = dataDir;
});

afterAll(() => {
  if (previous === undefined) delete process.env.HOWLNESS_DATA_DIR;
  else process.env.HOWLNESS_DATA_DIR = previous;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

interface Rig {
  host: InstanceType<typeof import('../src/sessions.js').SessionHost>;
  scope: Scope;
  timeline: TimelineStore;
  /** Every prompt the fake CLI received, in order. */
  prompts: string[];
  published: ReturnType<typeof vi.spyOn<InstanceType<typeof import('../src/ws.js').EventHub>, 'publish'>>;
  /** What runs inside the next turn, before it settles. */
  during: (run: () => Promise<void>) => void;
  duringReminder: (run: () => Promise<void>) => void;
  reply: (text: string) => void;
  /** A message that ends before a tool call (not the final one). */
  narrate: (text: string) => void;
  /** Emits one finished tool call in the turn that is running. */
  toolCall: (name?: string) => void;
  /** Emits one finished tool call with arguments. */
  emitTool: (callId: string, name: string, args: Record<string, unknown>) => void;
  /** Holds the next turn open until `cancel` arrives, then answers as a cancelled turn. */
  holdNextTurn: () => void;
  /** What the model says when the engine asks for the answer after a quiet final (`<required_answer>`). */
  setRequiredAnswer: (text: string) => void;
  created: (launchedBy?: string) => Promise<{ record: { id: string } }>;
}

async function rig(presetId = 'default'): Promise<Rig> {
  const { SessionHost } = await import('../src/sessions.js');
  const { EventHub } = await import('../src/ws.js');
  const scope: Scope = { id: `scope_stale_${Math.random().toString(36).slice(2, 8)}`, kind: 'folder', label: 'stale', path: dataDir, addedAt: '2026-12-01T00:00:00Z' };
  const prompts: string[] = [];
  let emit: (event: unknown) => void = () => undefined;
  let during: (() => Promise<void>) | null = null;
  let duringReminder: (() => Promise<void>) | null = null;
  let hold = false;
  let release: (() => void) | null = null;
  let cancelled = false;
  let requiredAnswer = 'The real answer.';
  const fakeSession = {
    id: 'copilot-session-stale',
    currentModelId: () => 'fake-model',
    catalog: () => ({ models: [] }),
    contextSelection: () => ({ contextTier: null, contextOptions: [] }),
    prompt: async (text: string) => {
      prompts.push(text);
      if (text.includes('<required_answer>')) {
        // The engine asked for the actual answer after a quiet final: give it one.
        emit({ type: 'assistant.end', text: requiredAnswer, final: true });
        return { stopReason: 'end_turn' };
      }
      if (text.includes('<internal_plan_reminder>')) {
        emit({ type: 'text', text: 'Acknowledged the reminder.' });
        emit({ type: 'assistant.end', text: 'Acknowledged the reminder.', final: true });
        const run = duringReminder;
        duringReminder = null;
        if (run) await run();
      }
      const run = during;
      during = null;
      if (run) await run();
      else if (text.includes('<notification_rule>')) emit({ type: 'assistant.end', text: '`NO_REPLY`.', final: true });
      if (hold) {
        hold = false;
        await new Promise<void>((resolve) => { release = resolve; });
      }
      return { stopReason: cancelled ? 'cancelled' : 'end_turn' };
    },
    cancel: () => {
      cancelled = true;
      release?.();
      release = null;
    },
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
      reopenSession: async (options: { onEvent: (event: unknown) => void }) => {
        return {
          ...fakeSession,
          prompt: (text: string) => {
            emit = options.onEvent;
            return fakeSession.prompt(text);
          },
        };
      },
      closeSession: async () => undefined,
      deleteSession: async () => undefined,
    } as never,
    attachments: { textOf: async () => null } as never,
    secrets: { names: () => [] } as never,
  });
  const created = async (launchedBy?: string): Promise<{ record: { id: string } }> => host.create({
    scope,
    title: 'stale',
    prompt: launchedBy ? undefined : 'Start.',
    cwd: dataDir,
    backend: 'copilot',
    presetId,
    launchedBy,
    wait: true,
  });
  return {
    host,
    scope,
    timeline,
    prompts,
    published,
    created,
    during: (run) => { during = run; },
    duringReminder: (run) => { duringReminder = run; },
    reply: (text) => emit({ type: 'assistant.end', text, final: true }),
    narrate: (text) => emit({ type: 'assistant.end', text, final: false }),
    toolCall: (name = 'read') => {
      const callId = `c${Math.random().toString(36).slice(2, 8)}`;
      emit({ type: 'tool.start', callId, name, title: name, args: {} });
      emit({ type: 'tool.end', callId, name, ok: true, result: { content: [{ type: 'text', text: 'ok' }] } });
    },
    emitTool: (callId, name, args) => {
      emit({ type: 'tool.start', callId, name, title: name, args });
      emit({ type: 'tool.end', callId, name, ok: true, result: { content: [{ type: 'text', text: 'ok' }] } });
    },
    holdNextTurn: () => { hold = true; cancelled = false; },
    setRequiredAnswer: (text: string) => { requiredAnswer = text; },
  };
}

/** Polls, so a loaded machine never decides a test. */
async function waitFor(check: () => boolean, ms = 20_000): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}

const stateOf = (r: Rig, id: string): string => r.host.summary(r.host.records().find((record) => record.id === id)!).state;

/** Waits for the turn (and a nudge's own turn) to be over, then a moment for any follow-up to show up. */
async function quiet(r: Rig, id: string): Promise<void> {
  await waitFor(() => stateOf(r, id) !== 'running');
  await new Promise((resolve) => setTimeout(resolve, 400));
}

const NOTE = '<internal_plan_note>';
const notes = (prompts: string[]): string[] => prompts.filter((text) => text.includes(NOTE));
// The start-of-request note names the same tools, but it is not the end-of-turn nudge.
const nudges = (prompts: string[]): string[] => prompts.filter((text) => text.includes('set_goal') && text.includes('todo_write') && !text.includes(NOTE));
const backstops = (prompts: string[]): string[] => prompts.filter((text) => text.includes('has not been touched since it was written'));
const seed = (): Array<{ content: string; status: 'pending' | 'in_progress' | 'completed' }> => [
  { content: 'Read the code', status: 'completed' },
  { content: 'Make the change', status: 'in_progress' },
  { content: 'Run checks', status: 'pending' },
];

describe('the end-of-turn plan nudge', () => {
  it('does not invent a plan after a turn that delegated with none', async () => {
    const r = await rig();
    const first = await r.created();
    const second = await r.created();
    r.during(async () => {
      await r.host.copilotMcpTools(first.record.id).call('message_session', { session_id: second.record.id, text: 'more work' });
    });
    await r.host.message(first.record.id, 'Take this on.');
    await quiet(r, first.record.id);
    expect(nudges(r.prompts)).toHaveLength(0);
    expect(r.prompts.some((text) => text.includes('you show the user no plan'))).toBe(false);
  }, 30_000);

  it('does not rewrite a finished plan after a long turn', async () => {
    const r = await rig();
    const session = await r.created();
    r.host.setGoal(session.record.id, { objective: 'The last round', status: 'done' });
    r.during(async () => {
      r.toolCall();
      r.toolCall('grep');
      r.toolCall('bash');
    });
    await r.host.message(session.record.id, 'Another round please.');
    await quiet(r, session.record.id);
    expect(nudges(r.prompts).filter((text) => !text.includes('previous request'))).toHaveLength(0);
  }, 30_000);

  it('leaves open steps to the footer for an ordinary session', async () => {
    const r = await rig();
    const session = await r.created();
    r.host.writeTodos(session.record.id, seed());
    r.during(async () => {
      for (let index = 0; index < 3; index += 1) r.toolCall();
    });
    await r.host.message(session.record.id, 'Keep going.');
    await quiet(r, session.record.id);
    expect(backstops(r.prompts)).toHaveLength(0);
  }, 30_000);

  it('still asks a lead session once per prompt when it left steps open', async () => {
    const r = await rig();
    const { record: { id } } = await r.host.create({ scope: r.scope, title: 'Lead', kind: 'workspace-master', cwd: dataDir, backend: 'copilot' });
    r.host.writeTodos(id, seed());
    const longTurn = () => {
      r.during(async () => {
        r.toolCall();
        r.toolCall();
        r.toolCall();
      });
      return r.host.message(id, 'Keep going.');
    };
    await longTurn();
    await waitFor(() => backstops(r.prompts).length > 0);
    await quiet(r, id);
    expect(backstops(r.prompts)).toHaveLength(1);

    // The next prompt is a new request: it gets its own nudge, and still only one.
    await longTurn();
    await waitFor(() => backstops(r.prompts).length > 1);
    await quiet(r, id);
    expect(backstops(r.prompts)).toHaveLength(2);
  }, 30_000);

  it('stays quiet for a turn that wrote the plan, an active goal and a short turn', async () => {
    const planned = await rig();
    const wrote = await planned.created();
    planned.host.setGoal(wrote.record.id, { objective: 'Done already', status: 'done' });
    planned.during(async () => {
      planned.toolCall();
      planned.toolCall();
      planned.toolCall();
      await planned.host.copilotMcpTools(wrote.record.id).call('todo_write', { todos: [{ content: 'keep going', status: 'in_progress' }] });
    });
    await planned.host.message(wrote.record.id, 'Next step.');
    await quiet(planned, wrote.record.id);
    expect(nudges(planned.prompts)).toHaveLength(0);

    const active = await rig();
    const ongoing = await active.created();
    active.host.setGoal(ongoing.record.id, { objective: 'Still going', status: 'active' });
    active.during(async () => {
      active.toolCall();
      active.toolCall();
      active.toolCall();
    });
    await active.host.message(ongoing.record.id, 'Carry on.');
    await quiet(active, ongoing.record.id);
    expect(nudges(active.prompts)).toHaveLength(0);

    const short = await rig();
    const quick = await short.created();
    short.host.setGoal(quick.record.id, { objective: 'Finished', status: 'done' });
    short.during(async () => {
      short.toolCall();
      short.toolCall();
    });
    await short.host.message(quick.record.id, 'A quick question.');
    await quiet(short, quick.record.id);
    expect(nudges(short.prompts)).toHaveLength(0);
  }, 30_000);

  it('stays quiet for a preset without the plan tools', async () => {
    const r = await rig('read-only');
    const session = await r.created();
    r.during(async () => {
      r.toolCall();
      r.toolCall();
      r.toolCall();
      r.toolCall();
    });
    await r.host.message(session.record.id, 'Look around.');
    await quiet(r, session.record.id);
    expect(nudges(r.prompts)).toHaveLength(0);
  }, 30_000);

  it('stays quiet after a stopped turn', async () => {
    const r = await rig();
    const session = await r.created();
    r.during(async () => {
      r.toolCall();
      r.toolCall();
      r.toolCall();
    });
    r.holdNextTurn();
    const started = r.host.message(session.record.id, 'Work on it.');
    await waitFor(() => r.host.summary(r.host.records().find((record) => record.id === session.record.id)!).state === 'running');
    await r.host.abort(session.record.id);
    await started.catch(() => undefined);
    await quiet(r, session.record.id);
    expect(nudges(r.prompts)).toHaveLength(0);
  }, 30_000);
});

describe('a real turn cannot end on the quiet reply', () => {
  it('asks for the answer when the model answers NO_REPLY without having answered', async () => {
    const r = await rig();
    const session = await r.created();
    await quiet(r, session.record.id);
    r.prompts.length = 0;
    r.during(async () => {
      await r.host.copilotMcpTools(session.record.id).call('suggest_next_steps', { steps: [] });
      r.reply('NO_REPLY');
    });
    await r.host.message(session.record.id, 'What happened with the task?');
    await waitFor(() => r.host.chat(session.record.id).items.some((item) => item.kind === 'assistant' && item.text === 'The real answer.'));
    await quiet(r, session.record.id);
    const items = r.host.chat(session.record.id).items;
    expect(items.some((item) => item.kind === 'assistant' && item.text === 'NO_REPLY')).toBe(false);
    expect(items.some((item) => item.kind === 'error')).toBe(false);
    expect(r.prompts.some((text) => text.includes('<required_answer>'))).toBe(true);
    expect(stateOf(r, session.record.id)).toBe('idle');
  }, 30_000);

  it('does not take a note written before suggest_next_steps as the answer', async () => {
    const r = await rig();
    const session = await r.created();
    await quiet(r, session.record.id);
    r.prompts.length = 0;
    let result = '';
    r.during(async () => {
      r.narrate('Let me wrap this up with the next steps.');
      result = String(await r.host.copilotMcpTools(session.record.id).call('suggest_next_steps', { steps: [] }));
      r.reply('NO_REPLY');
    });
    await r.host.message(session.record.id, 'What happened with the task?');
    await waitFor(() => r.host.chat(session.record.id).items.some((item) => item.kind === 'assistant' && item.text === 'The real answer.'));
    await quiet(r, session.record.id);
    expect(result).toContain('write your complete final reply');
    expect(r.prompts.some((text) => text.includes('<required_answer>'))).toBe(true);
    const items = r.host.chat(session.record.id).items;
    expect(items.some((item) => item.kind === 'assistant' && item.text === 'NO_REPLY')).toBe(false);
    expect(items.some((item) => item.kind === 'error')).toBe(false);
  }, 30_000);

  it('accepts the answer written after suggest_next_steps without asking again', async () => {
    const r = await rig();
    const session = await r.created();
    await quiet(r, session.record.id);
    r.prompts.length = 0;
    r.during(async () => {
      r.narrate('Let me wrap this up with the next steps.');
      await r.host.copilotMcpTools(session.record.id).call('suggest_next_steps', { steps: [] });
      r.reply('Here is what happened.');
    });
    await r.host.message(session.record.id, 'What happened with the task?');
    await quiet(r, session.record.id);
    expect(r.prompts.some((text) => text.includes('<required_answer>'))).toBe(false);
    expect(r.host.chat(session.record.id).items.some((item) => item.kind === 'assistant' && item.text === 'Here is what happened.')).toBe(true);
  }, 30_000);

  it('keeps an answer written between two next-step checks when the turn then ends on NO_REPLY', async () => {
    const r = await rig();
    const session = await r.created();
    await quiet(r, session.record.id);
    r.prompts.length = 0;
    r.during(async () => {
      const tools = r.host.copilotMcpTools(session.record.id);
      await tools.call('suggest_next_steps', { steps: [] });
      r.narrate('Here is what happened.');
      await tools.call('suggest_next_steps', { steps: [] });
      r.reply('NO_REPLY');
    });
    await r.host.message(session.record.id, 'What happened with the task?');
    await quiet(r, session.record.id);
    expect(r.prompts.some((text) => text.includes('<required_answer>'))).toBe(false);
    expect(r.host.chat(session.record.id).items.some((item) => item.kind === 'assistant' && item.text === 'Here is what happened.')).toBe(true);
  }, 30_000);

  it('fails the turn when the model answers NO_REPLY again after being asked', async () => {
    const r = await rig();
    const session = await r.created();
    await quiet(r, session.record.id);
    r.setRequiredAnswer('NO_REPLY');
    r.during(async () => {
      await r.host.copilotMcpTools(session.record.id).call('suggest_next_steps', { steps: [] });
      r.reply('NO_REPLY');
    });
    await r.host.message(session.record.id, 'Tell me what happened.');
    await waitFor(() => stateOf(r, session.record.id) !== 'running' && r.host.chat(session.record.id).items.some((item) => item.kind === 'error'));
    const items = r.host.chat(session.record.id).items;
    expect(items.find((item) => item.kind === 'error')).toMatchObject({ text: expect.stringContaining('without answering') });
    expect(items.some((item) => item.kind === 'assistant' && item.text === 'NO_REPLY')).toBe(false);
  }, 30_000);
});

describe('the plan footer on tool answers', () => {
  const seed = (): Array<{ content: string; status: 'pending' | 'in_progress' | 'completed' }> => [
    { content: 'Read the code', status: 'completed' },
    { content: 'Make the change', status: 'in_progress' },
    { content: 'Run checks', status: 'pending' },
  ];
  const notes4 = (r: Rig): void => { for (let index = 0; index < 4; index += 1) r.toolCall(); };

  it('adds one line to a howlness tool answer after four tools, then again after four more, and costs no turn', async () => {
    const r = await rig();
    const { record: { id } } = await r.created();
    r.host.writeTodos(id, seed());
    const answers: string[] = [];
    r.during(async () => {
      const tools = r.host.copilotMcpTools(id);
      const ask = async () => { answers.push(String(await tools.call('read_my_notes', {}))); };
      r.toolCall(); r.toolCall(); r.toolCall();
      await ask();
      notes4(r);
      await ask();
      await ask();
      notes4(r);
      await ask();
    });
    await r.host.message(id, 'Keep going.');
    await quiet(r, id);
    expect(answers[0]).not.toContain('[Plan:');
    expect(answers[1]).toContain('[Plan: 2 open, next "Make the change"');
    expect(answers[2]).not.toContain('[Plan:');
    expect(answers[3]).toContain('[Plan: 2 open');
    // The turn ended with no extra silent run for the reminder.
    expect(r.prompts.filter((text) => text.includes('[Plan:'))).toHaveLength(0);
    expect(r.prompts.filter((text) => text.includes('has not been touched'))).toHaveLength(0);
  }, 30_000);

  it('names an empty plan, and stops once the plan is written through a prefixed plan tool', async () => {
    const r = await rig();
    const { record: { id } } = await r.created();
    const answers: string[] = [];
    r.during(async () => {
      const tools = r.host.copilotMcpTools(id);
      notes4(r);
      answers.push(String(await tools.call('read_my_notes', {})));
      // The CLI names its MCP tools with the server prefix; they count as plan writes, not as work.
      r.toolCall('howlness-set_goal');
      await tools.call('set_goal', { objective: 'Do it', todos: seed() });
      r.toolCall(); r.toolCall(); r.toolCall();
      answers.push(String(await tools.call('read_my_notes', {})));
    });
    await r.host.message(id, 'Go.');
    await quiet(r, id);
    expect(answers[0]).toContain('[Plan: none yet');
    expect(answers[1]).not.toContain('[Plan:');
    expect(r.host.planOf(id).todos.map((todo) => todo.content)).toEqual(['Read the code', 'Make the change', 'Run checks']);
  }, 30_000);

  it('never adds it to a plan tool answer or for a preset that cannot plan', async () => {
    const r = await rig();
    const { record: { id } } = await r.created();
    const answers: string[] = [];
    r.during(async () => {
      notes4(r);
      answers.push(String(await r.host.copilotMcpTools(id).call('todo_write', { todos: seed() })));
    });
    await r.host.message(id, 'Go.');
    await quiet(r, id);
    expect(answers[0]).not.toContain('[Plan:');

    const quietRig = await rig('read-only');
    const session = await quietRig.created();
    quietRig.host.writeTodos(session.record.id, seed());
    quietRig.during(async () => {
      notes4(quietRig);
      answers.push(String(await quietRig.host.copilotMcpTools(session.record.id).call('read_my_notes', {})));
    });
    await quietRig.host.message(session.record.id, 'Look.');
    await quiet(quietRig, session.record.id);
    expect(answers[1]).not.toContain('[Plan:');
  }, 30_000);

  it('mirrors the CLI sql todos into the visible plan until the agent writes the plan itself', async () => {
    const r = await rig();
    const { record: { id } } = await r.created();
    const sql = (query: string, name = 'sql') => {
      const callId = 's' + Math.random().toString(36).slice(2, 8);
      emitSql(r, callId, name, query);
    };
    r.during(async () => {
      sql("INSERT INTO todos (id, title) VALUES ('a', 'Read the code'), ('b', 'Make the change')");
      sql("UPDATE todos SET status = 'done' WHERE id = 'a'");
    });
    await r.host.message(id, 'Plan with sql.');
    await quiet(r, id);
    expect(r.host.planOf(id).todos).toMatchObject([
      { content: 'Read the code', status: 'completed' },
      { content: 'Make the change', status: 'pending' },
    ]);

    r.during(async () => {
      await r.host.copilotMcpTools(id).call('todo_write', { todos: [{ content: 'Mine', status: 'in_progress' }] });
      sql("INSERT INTO todos (id, title) VALUES ('c', 'Ignored')");
    });
    await r.host.message(id, 'Now directly.');
    await quiet(r, id);
    expect(r.host.planOf(id).todos.map((todo) => todo.content)).toEqual(['Mine']);
  }, 30_000);
});

function emitSql(r: Rig, callId: string, name: string, query: string): void {
  r.emitTool(callId, name, { query });
}
describe('the start-of-request plan note', () => {
  it('tells the agent about a finished plan before its first tool call, once per user turn', async () => {
    const r = await rig();
    const { record: { id } } = await r.created();
    r.prompts.length = 0;
    r.host.setGoal(id, { objective: 'The previous request', status: 'done' });

    const seen: Array<{ noted: boolean; before: number }> = [];
    r.during(async () => {
      // The turn is running and has not made a tool call yet: the prompt it got already carries the note.
      seen.push({ noted: notes(r.prompts).length === 1, before: notes(r.prompts).length });
      r.toolCall();
    });
    await r.host.message(id, 'Now do something else.');
    await quiet(r, id);

    expect(seen).toEqual([{ noted: true, before: 1 }]);
    const note = notes(r.prompts)[0]!;
    expect(note).toContain('from the previous request');
    expect(note).toContain('The previous request');
    expect(note).toContain('set_goal');
    expect(note).toContain('todo_write');
    expect(note).toContain('only a question');
    // The note rides on the user's prompt, ahead of it.
    expect(note.indexOf(NOTE)).toBeLessThan(note.indexOf('Now do something else.'));
    // A second request from the user is a second turn: one more note, not two.
    r.during(async () => r.toolCall());
    await r.host.message(id, 'And another thing.');
    await quiet(r, id);
    expect(notes(r.prompts)).toHaveLength(2);
  }, 30_000);

  it('a set_goal written in the turn stops the end-of-turn nudge', async () => {
    const r = await rig();
    const { record: { id } } = await r.created();
    r.prompts.length = 0;
    r.host.setGoal(id, { objective: 'Done before', status: 'done' });
    r.during(async () => {
      r.toolCall();
      r.toolCall();
      r.toolCall();
      await r.host.copilotMcpTools(id).call('set_goal', { objective: 'The new request' });
    });
    await r.host.message(id, 'A new request.');
    await quiet(r, id);
    expect(notes(r.prompts)).toHaveLength(1);
    expect(nudges(r.prompts).filter((text) => text.includes('you show the user no plan'))).toHaveLength(0);
  }, 30_000);

  it('hints a fresh session once to start with set_goal and todos, and says nothing while the plan is current', async () => {
    const none = await rig();
    const fresh = await none.created();
    none.prompts.length = 0;
    await none.host.message(fresh.record.id, 'First request.');
    await quiet(none, fresh.record.id);
    expect(notes(none.prompts)).toHaveLength(1);
    expect(notes(none.prompts)[0]).toContain('No goal or todos yet');

    const current = await rig();
    const working = await current.created();
    current.prompts.length = 0;
    current.host.setGoal(working.record.id, { objective: 'Still going', status: 'active' });
    await current.host.message(working.record.id, 'Carry on.');
    await quiet(current, working.record.id);
    expect(notes(current.prompts)).toHaveLength(0);
  }, 30_000);

  it('says nothing for an app report or an internal turn', async () => {
    const r = await rig();
    const { record: { id } } = await r.created();
    r.prompts.length = 0;
    r.host.setGoal(id, { objective: 'Finished earlier', status: 'done' });
    await r.host.message(id, 'howlness: A session finished its turn.', [], { from: 'app', sender: { sessionId: 'child', title: 'Child' } });
    await quiet(r, id);
    expect(notes(r.prompts)).toHaveLength(0);

    await r.host.message(id, 'Steering note.', [], { from: 'internal' });
    await quiet(r, id);
    expect(notes(r.prompts)).toHaveLength(0);
  }, 30_000);

  it('says nothing to a preset without the plan tools', async () => {
    const r = await rig('read-only');
    const { record: { id } } = await r.created();
    r.prompts.length = 0;
    r.host.setGoal(id, { objective: 'Finished earlier', status: 'done' });
    await r.host.message(id, 'Another request.');
    await quiet(r, id);
    expect(notes(r.prompts)).toHaveLength(0);
  }, 30_000);
});
