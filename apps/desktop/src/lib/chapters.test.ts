import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@howlness/protocol';
import { chapterRows, toChapters, type Chapter, type ThreadEntry } from './chapters';
import { groupNotifications } from './notifications';
import { withoutInternalTurns } from './internalTurns';
import { emptyPlanState, planAfter, planBeforeUsers, planStep } from './planState';
import { groupTimeline } from './processGroups';

let n = 0;
const base = () => ({ id: `i${(n += 1)}`, at: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString() });
const user = (extra: object = {}): TimelineItem => ({ kind: 'user', ...base(), text: 'go', ...extra });
const say = (text: string): TimelineItem => ({ kind: 'assistant', ...base(), text });
const think = (text = 'hm'): TimelineItem => ({ kind: 'thinking', ...base(), text });
const tool = (name = 'read', args: unknown = { path: 'a.ts' }, ok: boolean | undefined = true): TimelineItem =>
  ({ kind: 'tool', ...base(), callId: 'c', name, title: name, args, ok, ...(ok === undefined ? {} : { resultText: 'ok' }) });
const question = (): TimelineItem => ({ kind: 'question', ...base(), question: { id: 'q', question: '?', choices: [] } } as unknown as TimelineItem);
const approval = (decision?: string): TimelineItem => ({ kind: 'approval', ...base(), approval: { id: 'a', toolName: 'bash', title: 'x', decision } } as unknown as TimelineItem);

const run = (items: TimelineItem[], running = false): ThreadEntry[] => toChapters(groupTimeline(items, running, true));
const chapters = (entries: ThreadEntry[]) => entries.filter((entry): entry is Chapter => entry.kind === 'chapter');
const kinds = (entries: ThreadEntry[]) => entries.map((entry) => (entry.kind === 'item' ? entry.item.kind : entry.kind));

describe('toChapters', () => {
  it('titles each run of steps with its note and closes it with what the next note found', () => {
    const entries = run([user(), say("I'll find where payments are created."), tool(), tool(), say("Every click sends a request. Now I'll reproduce that."), tool('bash', { command: 'npm test' }, false), say('Done: it no longer charges twice.')]);
    expect(kinds(entries)).toEqual(['user', 'chapter', 'chapter', 'assistant']);
    expect(chapters(entries)).toMatchObject([
      { title: 'Find where payments are created', found: 'Every click sends a request.', steps: 2, failed: false, active: false },
      { title: 'Reproduce that', found: '', steps: 1, failed: true },
    ]);
  });

  it('keeps every row of a turn somewhere: in a chapter, or in the thread', () => {
    const items = [user(), think(), say("I'll look."), tool(), think(), approval('allow_once'), say('It is the cache. Decision: clear it over a restart. Faster.'), tool('edit'), question(), tool(), tool('todo_write', { todos: [] }), say('Fixed.'), think()];
    const entries = run(items);
    const shown = new Set(entries.flatMap((entry) => (entry.kind === 'chapter' ? entry.ids : entry.kind === 'decision' ? [entry.noteId] : [entry.item.id])));
    expect(items.filter((item) => !shown.has(item.id)).map((item) => item.kind)).toEqual([]);
  });

  it('shows a decision between the chapters, where it was made', () => {
    const entries = run([user(), tool(), say("Confirmed, it is the server.\nDecision: a key over a lock. It covers retries.\n\nI'll add the key."), tool('edit'), say('Done.')]);
    expect(kinds(entries)).toEqual(['user', 'chapter', 'decision', 'chapter', 'assistant']);
    expect(entries[2]).toMatchObject({ decision: { title: 'A key over a lock', why: 'It covers retries.' } });
  });

  it('keeps a long note with a decision in the chapters even when the final reply is short', () => {
    const note = "Reproduced: two clicks, two charges.\n\nDecision: a payment key per order over disabling the button. Disabling only stops clicks on that page; a retry after a dropped connection would still charge again.\n\nNow I'll make the second request reuse the first payment.";
    expect(kinds(run([user(), tool(), say(note), tool('edit'), say('Done.')]))).toEqual(['user', 'chapter', 'decision', 'chapter', 'assistant']);
    // A real result written before a thin last reply still stands in the thread.
    const result = `The charge is made twice because the server never checks for an earlier one. ${'It affects every order placed with a slow connection. '.repeat(4)}`;
    expect(kinds(run([user(), tool(), say(result), tool('edit'), say('Done.')]))).toEqual(['user', 'chapter', 'assistant', 'chapter', 'assistant']);
  });

  it('falls back to the plan step, then to a plain summary, when the agent wrote nothing', () => {
    const plan = (active: number) => tool('todo_write', { todos: ['Find the bug', 'Fix it'].map((content, index) => ({ content, status: index < active ? 'completed' : index === active ? 'in_progress' : 'pending' })) });
    expect(chapters(run([user(), plan(0), tool(), tool(), plan(1), tool('edit'), say('Done.')])).map((chapter) => chapter.title)).toEqual(['Find the bug', 'Fix it']);
    expect(chapters(run([user(), tool(), tool('bash', { command: 'ls' }), say('Done.')])).map((chapter) => chapter.title)).toEqual(['Read 1 file, ran 1 command']);
  });

  it('keeps the same chapters, by id, from the first step to the end of the turn', () => {
    const items = [user(), say("I'll look."), tool(), say("Found it, it is the cache. I'll fix it."), tool('edit'), tool('bash', { command: 'npm test' }), say('Fixed, and the tests pass.')];
    const final = chapters(run(items)).map((chapter) => chapter.id);
    for (let end = 3; end <= items.length; end += 1) {
      const ids = chapters(run(items.slice(0, end), true)).map((chapter) => chapter.id);
      expect(ids).toEqual(final.slice(0, ids.length));
    }
  });

  it('runs only the newest chapter, and leaves text no step has followed open', () => {
    const items = [user(), say("I'll look."), tool(), say("I'll fix it."), tool('edit', {}, undefined)];
    expect(chapters(run(items, true)).map((chapter) => chapter.active)).toEqual([false, true]);
    const writing = run([...items.slice(0, 3), say('It was the cache.')], true);
    expect(kinds(writing)).toEqual(['user', 'chapter', 'assistant']);
    expect(chapters(writing)[0].active).toBe(false);
  });

  it('shows the newest steps while it runs closed, all when open, none once it is done', () => {
    const [chapter] = chapters(run([user(), say("I'll look."), think(), ...Array.from({ length: 5 }, () => tool())], true));
    expect(chapterRows(chapter, false)).toHaveLength(3);
    expect(chapterRows(chapter, true)).toHaveLength(6);
    expect(chapterRows({ ...chapter, active: false }, false)).toHaveLength(0);
  });

  it('keeps an approval that waits or was refused in the thread, and folds a granted one into its chapter', () => {
    expect(kinds(run([user(), tool(), approval(), tool(), say('ok')]))).toContain('approval');
    expect(kinds(run([user(), tool(), approval('deny'), tool(), say('ok')]))).toContain('approval');
    expect(kinds(run([user(), tool(), approval('allow_once'), tool(), say('ok')]))).toEqual(['user', 'chapter', 'assistant']);
  });

  it('gives a plain answer one quiet line for its reasoning, and none while it runs', () => {
    expect(chapters(run([user(), think(), say('Port 8787.')]))).toMatchObject([{ aside: true, title: 'Reasoning' }]);
    expect(chapters(run([user(), think()], true))).toEqual([]);
  });

  it('shows a note no step followed as plain text', () => {
    expect(kinds(run([user(), say('I need to ask you something first.'), question(), tool(), say('ok')]))).toEqual(['user', 'assistant', 'question', 'chapter', 'assistant']);
  });

  it('handles a live Copilot turn: one note per call', () => {
    const entries = run([user(), say('I’m running the cart check first to capture the failure.'), tool('bash', { command: 'node x', description: 'Run the cart check' }), say('I’m fixing the cart total.'), tool('edit', { patch: '' }), say('Fixed `src/cart.mjs`.')]);
    expect(chapters(entries).map((chapter) => chapter.title)).toEqual(['Running the cart check first to capture the failure', 'Fixing the cart total']);
  });
});

describe('chapter titles and the plan', () => {
  const todos = (...steps: Array<[string, 'pending' | 'in_progress' | 'completed']>) => tool('todo_write', { todos: steps.map(([content, status]) => ({ content, status })) });
  const tick = (args: object) => tool('todo_tick', args);
  const notice = (): TimelineItem => user({ from: 'app', sender: { sessionId: 's2', title: 'Aggregator' }, text: 'howlness: the session finished' });
  /** What ChatView does: fold the notification and internal turns, but read the plan from everything. */
  const thread = (items: TimelineItem[], withPlans = true) => {
    const shown = withoutInternalTurns(groupNotifications(items).items);
    return chapters(toChapters(groupTimeline(shown, false, true), '', withPlans ? planBeforeUsers(items) : undefined)).map((chapter) => chapter.title);
  };
  const plain = chapters(run([user(), tool('grep', { pattern: 'market' }), tool(), say('Yes.')]))[0].title;
  const followUp = (): TimelineItem[] => [user({ text: 'is that possible?' }), tool('grep', { pattern: 'market' }), tool(), say('Yes.')];

  it('does not title a later question with a step a folded notification turn finished', () => {
    const items = [user(), say("I'll push the aggregator changes."), todos(['Commit and push aggregator changes', 'in_progress']), tool('bash'), notice(), tick({ step: 1, status: 'completed' }), tool('set_goal', { objective: 'Push', status: 'done' }), say('Pushed it.'), ...followUp()];
    expect(thread(items, false).at(-1)).toBe('Commit and push aggregator changes');
    expect(thread(items).at(-1)).toBe(plain);
    expect(thread(items)[0]).toBe('Push the aggregator changes');
  });

  it('does the same for a hidden internal turn', () => {
    const items = [user(), say("I'll fix the cart."), todos(['Fix the cart', 'in_progress']), tool('edit'), say('Done.'), user({ from: 'internal', text: '' }), todos(['Fix the cart', 'completed']), ...followUp()];
    expect(thread(items, false).at(-1)).toBe('Fix the cart');
    expect(thread(items).at(-1)).toBe(plain);
  });

  it('does not repeat a step an earlier turn already titled, until the plan moves to it again', () => {
    const first = [user(), todos(['Find the bug', 'in_progress'], ['Fix it', 'pending']), tool(), say('Found it.')];
    expect(thread([...first, ...followUp()])).toEqual(['Find the bug', plain]);
    expect(thread([...first, user(), tick({ step: 2, status: 'in_progress' }), tool(), say('ok')])).toEqual(['Find the bug', 'Fix it']);
    expect(thread([...first, user(), tick({ step: 2, status: 'in_progress' }), tool(), tick({ step: 1, status: 'in_progress' }), tool(), say('ok')])).toEqual(['Find the bug', 'Fix it', 'Find the bug']);
  });

  it('titles with the steps a set_goal call carries, and not once it is done or cleared', () => {
    const goal = (extra: object) => tool('set_goal', { objective: 'Ship the fix', ...extra });
    const steps = { todos: [{ content: 'Write the fix', status: 'in_progress' }, { content: 'Run checks', status: 'pending' }] };
    expect(thread([user(), goal(steps), tool(), say('ok')])).toEqual(['Write the fix']);
    expect(thread([user(), goal(steps), tool(), say('ok'), user(), goal({ status: 'done' }), tool(), say('ok'), ...followUp()]).at(-1)).toBe(plain);
    expect(thread([user(), goal(steps), tool(), say('ok'), user(), tool('set_goal', { objective: '' }), ...followUp()]).at(-1)).toBe(plain);
    // New steps written after the goal ended are the plan again.
    expect(thread([user(), goal({ ...steps, status: 'done' }), user(), todos(['Next job', 'in_progress']), tool(), say('ok')])).toEqual(['Next job']);
  });

  it('follows the engine: a step in progress takes the marker, a finished one passes it on, a refused call changes nothing', () => {
    const state = (...calls: TimelineItem[]) => calls.reduce((current, call) => planAfter(current, call as Extract<TimelineItem, { kind: 'tool' }>), emptyPlanState());
    const list = todos(['A', 'in_progress'], ['B', 'pending'], ['C', 'pending']);
    const moved = state(list, tick({ step: 3, status: 'in_progress' }));
    expect(moved.todos.map((todo) => todo.status)).toEqual(['pending', 'pending', 'in_progress']);
    expect(planStep(state(list, tick({ step: 1, status: 'completed' })))).toBe('B');
    expect(planStep(state(list, tick({ content: 'A', status: 'completed' }), tick({ step: 2, status: 'completed' })))).toBe('C');
    expect(planStep(state(list, tick({ step: 1, status: 'completed', advance: false })))).toBe('');
    expect(planStep(state(list, tick({ step: 1, status: 'completed' }), tick({ step: 2, status: 'completed' }), tick({ step: 3, status: 'completed' })))).toBe('');
    // An unknown step, a missing status, a failed call and an unreadable list leave the plan as it was.
    expect(state(list, tick({ step: 9, status: 'completed' }))).toEqual(state(list));
    expect(state(list, tick({ step: 1 }))).toEqual(state(list));
    expect(state(list, tool('todo_tick', { step: 1, status: 'completed' }, false))).toEqual(state(list));
    expect(state(list, tool('todo_write', {}))).toEqual(state(list));
    // Only the first step in progress of a written list stays so.
    expect(state(todos(['A', 'in_progress'], ['B', 'in_progress'])).todos.map((todo) => todo.status)).toEqual(['in_progress', 'pending']);
  });
});
