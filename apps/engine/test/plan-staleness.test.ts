import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Scope } from '@howlness/protocol';
import { TimelineStore } from '../src/timeline.js';
import { tempDir } from './helpers/tmp.js';

/**
 * The stale-plan backstop at the end of a turn: a turn that did work a plan should describe (it delegated, or ran several
 * tools) while the plan it shows the user was empty, or finished, gets one follow-up asking for set_goal and todo_write —
 * once per prompt, never for a preset without the plan tools, never after a stopped turn. The summary's `planStale`
 * carries the same verdict to the rail and the session header, and a plan call clears it.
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
  /** Emits one finished tool call in the turn that is running. */
  toolCall: (name?: string) => void;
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
    toolCall: (name = 'read') => {
      const callId = `c${Math.random().toString(36).slice(2, 8)}`;
      emit({ type: 'tool.start', callId, name, title: name, args: {} });
      emit({ type: 'tool.end', callId, name, ok: true, result: { content: [{ type: 'text', text: 'ok' }] } });
    },
    holdNextTurn: () => { hold = true; cancelled = false; },
    setRequiredAnswer: (text: string) => { requiredAnswer = text; },
  };
}

/** Polls, so a loaded machine never decides a test. */
async function waitFor(check: () => boolean, ms = 5000): Promise<void> {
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

const planState = async (host: Rig['host'], id: string): Promise<{ goalStatus: string | null; planStale?: boolean }> => {
  const summary = host.summary(host.records().find((record) => record.id === id)!);
  return { goalStatus: summary.goalStatus ?? null, planStale: summary.planStale };
};

describe('the stale-plan nudge', () => {
  it('asks once for a plan after a turn that delegated with none', async () => {
    const r = await rig();
    const first = await r.created();
    const second = await r.created();
    r.during(async () => {
      await r.host.copilotMcpTools(first.record.id).call('message_session', { session_id: second.record.id, text: 'more work' });
    });
    await r.host.message(first.record.id, 'Take this on.');
    await waitFor(() => nudges(r.prompts).length > 0);

    const asked = nudges(r.prompts);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/messaged 1 other session/);
    expect(asked[0]).toMatch(/you show the user no plan/);
    // The flag the rail and the session header draw is set with it.
    expect((await planState(r.host, first.record.id)).planStale).toBe(true);
    // The nudge runs as a turn of its own, and that turn cannot nudge again.
    await quiet(r, first.record.id);
    expect(nudges(r.prompts)).toHaveLength(1);
  }, 30_000);

  it('asks after a long turn while the goal is marked done', async () => {
    const r = await rig();
    const session = await r.created();
    r.host.setGoal(session.record.id, { objective: 'The last round', status: 'done' });
    r.during(async () => {
      r.toolCall();
      r.toolCall('grep');
      r.toolCall('bash');
    });
    await r.host.message(session.record.id, 'Another round please.');
    await waitFor(() => nudges(r.prompts).length > 0);

    const asked = nudges(r.prompts);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/still marked done/);
    expect(asked[0]).toMatch(/ran 3 tools/);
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
    // Writing the plan clears the mark too.
    expect((await planState(planned.host, wrote.record.id)).planStale).toBeUndefined();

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

  it('asks once per prompt, and again for the next one', async () => {
    const r = await rig();
    const session = await r.created();
    const longTurn = () => {
      r.during(async () => {
        r.toolCall();
        r.toolCall();
        r.toolCall();
      });
      return r.host.message(session.record.id, 'Keep going.');
    };
    await longTurn();
    await waitFor(() => nudges(r.prompts).length > 0);
    await quiet(r, session.record.id);
    expect(nudges(r.prompts)).toHaveLength(1);

    // The next prompt is a new request: it gets its own nudge, and still only one.
    await longTurn();
    await waitFor(() => nudges(r.prompts).length > 1);
    await quiet(r, session.record.id);
    expect(nudges(r.prompts)).toHaveLength(2);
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

describe('the mid-turn plan reminder', () => {
  const REMINDER = 'Todo list (shown in the session header)';
  const reminders = (prompts: string[]): string[] => prompts.filter((text) => text.includes(REMINDER));
  const backstops = (prompts: string[]): string[] => prompts.filter((text) => text.includes('has not been touched since it was written'));
  const seed = (id: string): Array<{ content: string; status: 'pending' | 'in_progress' | 'completed' }> => [
    { content: 'Read the code', status: 'completed' },
    { content: 'Make the change', status: 'in_progress' },
    { content: 'Run checks', status: 'pending' },
  ];

  it('records a hidden boundary before a reminder reads status and updates the checklist', async () => {
    const r = await rig();
    const lead = (title: string, launchedBy?: string) => r.host.create({
      scope: r.scope, title, kind: 'workspace-master', cwd: dataDir, backend: 'copilot', launchedBy,
    });
    const upstream = (await lead('Upstream')).record.id;
    const coordinator = (await lead('Coordinator', upstream)).record.id;
    const { record: { id } } = await r.created(coordinator);
    const reports = (recipient: string, sender: string) => r.host.chat(recipient).items
      .filter((item) => item.kind === 'user' && item.from === 'app' && item.sender?.sessionId === sender);
    const statusTool = 'mcp__howlness__openspec_status';
    const tickTool = 'mcp__howlness__todo_tick';
    r.host.writeTodos(id, seed(id));
    r.during(async () => {
      r.toolCall(statusTool);
      for (let index = 0; index < 3; index += 1) r.toolCall();
      r.reply('The requested work is complete.');
    });
    r.duringReminder(async () => {
      r.toolCall(statusTool);
      r.toolCall(tickTool);
      await r.host.copilotMcpTools(id).call('todo_tick', { step: 2, status: 'completed' });
    });

    await r.host.message(id, 'Finish the change.');
    await waitFor(() => r.host.planOf(id).todos[1]?.status === 'completed' && stateOf(r, id) === 'idle');
    // Room for a follow-up to start: the end-of-turn nudge queued with the reminder described the plan before the
    // reminder run ticked it, so it must be dropped rather than run as a third, silent turn.
    await quiet(r, id);
    expect(backstops(r.prompts)).toEqual([]);

    const events = r.published.mock.calls.map(([event]) => event).filter((event) => event.sessionId === id);
    const answer = events.findIndex((event) => event.type === 'message.end' && event.text === 'The requested work is complete.');
    const boundary = events.findIndex((event) => event.type === 'message.user' && event.from === 'internal');
    const reminderRun = events.findIndex((event, index) => index > answer && event.type === 'run.start');
    expect(answer).toBeGreaterThanOrEqual(0);
    expect(boundary).toBeGreaterThan(answer);
    expect(reminderRun).toBeGreaterThan(boundary);
    expect(events.filter((event) => event.type === 'tool.start' && event.name === statusTool)).toHaveLength(2);
    expect(events.some((event) => event.type === 'message.end' && event.text === 'Acknowledged the reminder.')).toBe(false);
    expect(events.slice(answer).filter((event) => event.type === 'run.end').map(({ reason, quiet }) => ({ reason, quiet }))).toEqual([
      { reason: 'done', quiet: undefined },
      { reason: 'done', quiet: true },
    ]);

    r.timeline.flush(id);
    const saved = new TimelineStore().list(id);
    const savedAnswer = saved.findIndex((item) => item.kind === 'assistant');
    expect(savedAnswer).toBeGreaterThan(0);
    expect(saved.slice(savedAnswer - 1, savedAnswer + 4)).toMatchObject([
      { kind: 'tool', name: 'read' },
      { kind: 'assistant', text: 'The requested work is complete.' },
      { kind: 'user', from: 'internal', text: '' },
      { kind: 'tool', name: statusTool },
      { kind: 'tool', name: tickTool },
    ]);
    expect(r.host.chat(id).lastPrompt).toBe('Finish the change.');
    await waitFor(() => reports(coordinator, id).length > 0 && stateOf(r, coordinator) === 'idle');
    r.during(async () => r.reply('The retry finished.'));
    await r.host.retry(id);
    await waitFor(() => stateOf(r, id) === 'idle');
    expect(r.host.chat(id).items.slice(-2)).toMatchObject([
      { kind: 'user', text: 'Finish the change.' },
      { kind: 'assistant', text: 'The retry finished.' },
    ]);
    await waitFor(() => reports(coordinator, id).some((item) => item.kind === 'user' && item.text.includes('The retry finished.')));
    expect(reports(coordinator, id)).toMatchObject([
      { text: expect.stringContaining('The requested work is complete.') },
      { text: expect.stringContaining('The retry finished.') },
    ]);
    await waitFor(() => r.published.mock.calls.filter(([event]) => event.type === 'run.end' && event.sessionId === coordinator).length >= 2);
    expect(r.published.mock.calls.map(([event]) => event)
      .filter((event) => event.type === 'run.end' && event.sessionId === coordinator)).toMatchObject([
      { reason: 'done', quiet: true },
      { reason: 'done', quiet: true },
    ]);
    expect(reports(upstream, coordinator)).toEqual([]);
  }, 30_000);

  it('still announces a meaningful briefing in reply to an automatic report', async () => {
    const r = await rig();
    const { record: { id } } = await r.created();
    r.published.mockClear();
    r.during(async () => r.reply('SonarQube found a regression that needs a decision.'));
    await r.host.message(id, 'howlness: A session finished its turn.', [], {
      from: 'app', sender: { sessionId: 'child', title: 'SonarQube' },
    });
    await waitFor(() => stateOf(r, id) === 'idle');
    const ends = r.published.mock.calls.map(([event]) => event)
      .filter((event) => event.type === 'run.end').filter((event) => event.sessionId === id);
    expect(ends).toHaveLength(1);
    expect(ends[0]?.quiet).toBeUndefined();
    expect(r.host.record(id)?.lastResult).toBe('SonarQube found a regression that needs a decision.');
  });

  it('reminds once, naming the next step, when four tools ran since the plan — and the turn-end nudge still follows', async () => {
    const r = await rig();
    const session = await r.created();
    r.host.writeTodos(session.record.id, seed(session.record.id));
    r.during(async () => {
      for (let index = 0; index < 6; index += 1) r.toolCall();
      expect(r.host.chat(session.record.id).queue).toEqual([]);
      expect(reminders(r.prompts)).toEqual([]);
      expect(await r.host.message(session.record.id, 'A real follow-up.')).toMatchObject({ queued: true });
      expect(r.host.chat(session.record.id).queue.map((item) => item.text)).toEqual(['A real follow-up.']);
    });
    await r.host.message(session.record.id, 'Keep going.');
    await quiet(r, session.record.id);

    const heard = reminders(r.prompts);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toContain('2 open, next is "Make the change"');
    expect(heard[0]).toContain('todo_tick');
    // The reminder does not consume the once-per-prompt gate: a model that ignores it is still caught at the end.
    expect(backstops(r.prompts)).toHaveLength(1);
    expect(r.prompts.some((text) => text.includes('A real follow-up.'))).toBe(true);
    const events = JSON.stringify(r.published.mock.calls);
    expect(events).not.toContain(REMINDER);
    expect(events).not.toContain('Acknowledged the reminder.');
    expect(events).toContain('A real follow-up.');
    // The plan is still open at the end of the turn: nothing ticked it for the model.
    expect(r.host.planOf(session.record.id).todos.map((todo) => todo.status)).toEqual(['completed', 'in_progress', 'pending']);
  }, 30_000);

  it('stays quiet while three tools ran since the plan', async () => {
    const r = await rig();
    const session = await r.created();
    r.host.writeTodos(session.record.id, seed(session.record.id));
    r.during(async () => {
      r.toolCall();
      r.toolCall();
      r.toolCall();
    });
    await r.host.message(session.record.id, 'Keep going.');
    await quiet(r, session.record.id);
    expect(reminders(r.prompts)).toHaveLength(0);
    // Three tools is still a turn the end-of-turn nudge reads as work worth re-planning.
    expect(backstops(r.prompts)).toHaveLength(1);
  }, 30_000);

  it('never reminds a preset that cannot plan', async () => {
    const r = await rig('read-only');
    const session = await r.created();
    r.host.writeTodos(session.record.id, seed(session.record.id));
    r.during(async () => {
      for (let index = 0; index < 6; index += 1) r.toolCall();
    });
    await r.host.message(session.record.id, 'Look around.');
    await quiet(r, session.record.id);
    expect(reminders(r.prompts)).toHaveLength(0);
    expect(backstops(r.prompts)).toHaveLength(0);
  }, 30_000);

  it('counts the plan as current again after a tick, and catches a plan written early when the turn ends', async () => {
    const r = await rig();
    const session = await r.created();
    // A turn that writes its plan first and then works: the old "the turn touched the plan" exemption hid exactly this.
    r.during(async () => {
      await r.host.copilotMcpTools(session.record.id).call('todo_write', { todos: seed(session.record.id) });
      r.toolCall();
      r.toolCall();
      r.toolCall();
    });
    await r.host.message(session.record.id, 'Start on it.');
    await quiet(r, session.record.id);
    const heard = backstops(r.prompts);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toContain('you ran 3 tools since then');
    expect(heard[0]).toContain('2 steps are still open');
  }, 30_000);
});

describe('the start-of-request plan note', () => {
  it('marks a finished plan stale and tells the agent before its first tool call, once per user turn', async () => {
    const r = await rig();
    const { record: { id } } = await r.created();
    r.host.setGoal(id, { objective: 'The previous request', status: 'done' });
    expect((await planState(r.host, id)).planStale).toBeUndefined();

    const seen: Array<{ noted: boolean; stale: boolean | undefined; before: number }> = [];
    r.during(async () => {
      // The turn is running and has not made a tool call yet: the prompt it got already carries the note, and the mark is set.
      seen.push({ noted: notes(r.prompts).length === 1, stale: (await planState(r.host, id)).planStale, before: notes(r.prompts).length });
      r.toolCall();
    });
    await r.host.message(id, 'Now do something else.');
    await quiet(r, id);

    expect(seen).toEqual([{ noted: true, stale: true, before: 1 }]);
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

  it('is cleared by set_goal, and a plan written last stops the end-of-turn nudge', async () => {
    const r = await rig();
    const { record: { id } } = await r.created();
    r.host.setGoal(id, { objective: 'Done before', status: 'done' });
    let staleAtStart: boolean | undefined;
    r.during(async () => {
      staleAtStart = (await planState(r.host, id)).planStale;
      r.toolCall();
      r.toolCall();
      r.toolCall();
      await r.host.copilotMcpTools(id).call('set_goal', { objective: 'The new request' });
    });
    await r.host.message(id, 'A new request.');
    await quiet(r, id);
    expect(staleAtStart).toBe(true);
    expect((await planState(r.host, id)).planStale).toBeUndefined();
    expect(notes(r.prompts)).toHaveLength(1);
    expect(nudges(r.prompts).filter((text) => text.includes('you show the user no plan'))).toHaveLength(0);
  }, 30_000);

  it('says nothing to a session that never wrote a plan, and nothing while the plan is current', async () => {
    const none = await rig();
    const fresh = await none.created();
    await none.host.message(fresh.record.id, 'First request.');
    await quiet(none, fresh.record.id);
    expect(notes(none.prompts)).toHaveLength(0);
    expect((await planState(none.host, fresh.record.id)).planStale).toBeUndefined();

    const current = await rig();
    const working = await current.created();
    current.host.setGoal(working.record.id, { objective: 'Still going', status: 'active' });
    await current.host.message(working.record.id, 'Carry on.');
    await quiet(current, working.record.id);
    expect(notes(current.prompts)).toHaveLength(0);
  }, 30_000);

  it('says nothing for an app report or an internal turn, and does not mark the plan stale for them', async () => {
    const r = await rig();
    const { record: { id } } = await r.created();
    r.host.setGoal(id, { objective: 'Finished earlier', status: 'done' });
    await r.host.message(id, 'howlness: A session finished its turn.', [], { from: 'app', sender: { sessionId: 'child', title: 'Child' } });
    await quiet(r, id);
    expect(notes(r.prompts)).toHaveLength(0);
    expect((await planState(r.host, id)).planStale).toBeUndefined();

    await r.host.message(id, 'Steering note.', [], { from: 'internal' });
    await quiet(r, id);
    expect(notes(r.prompts)).toHaveLength(0);
    expect((await planState(r.host, id)).planStale).toBeUndefined();
  }, 30_000);

  it('says nothing to a preset without the plan tools', async () => {
    const r = await rig('read-only');
    const { record: { id } } = await r.created();
    r.host.setGoal(id, { objective: 'Finished earlier', status: 'done' });
    await r.host.message(id, 'Another request.');
    await quiet(r, id);
    expect(notes(r.prompts)).toHaveLength(0);
  }, 30_000);
});
