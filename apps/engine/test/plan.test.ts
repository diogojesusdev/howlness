import { describe, expect, it } from 'vitest';
import type { SessionGoal, TodoItem } from '@howlness/protocol';
import { MAX_TODOS, PLAN_STALE_TOOL_CALLS, PlanWatch, describePlan, emptyPlan, planProgress, sanitizePlan, setGoal, setTodos, shortTitle, stalePlanNudge, staleTodoNote, SHORT_TITLE_MAX, type PlanWork } from '../src/plan.js';

const goal = (overrides: Partial<SessionGoal> = {}): SessionGoal => ({
  objective: 'Ship the queue',
  doneWhen: 'the tests pass',
  status: 'active',
  note: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('the session goal', () => {
  it('normalises the text and defaults to active', () => {
    const created = setGoal(null, { objective: '  Ship   the queue ', doneWhen: '  the tests pass  ' });
    expect(created).toMatchObject({ objective: 'Ship the queue', doneWhen: 'the tests pass', status: 'active' });
    expect(created?.createdAt).toBeTruthy();
    expect(created?.updatedAt).toBe(created?.createdAt);
  });

  it('clears the goal when the objective is empty', () => {
    expect(setGoal(goal(), { objective: '   ' })).toBeNull();
    expect(setGoal(goal(), {})).toBeNull();
  });

  it('redefines in place: keeps createdAt, bumps updatedAt, keeps fields it was not given', () => {
    const redefined = setGoal(goal(), { objective: 'Ship the plan feature' });
    expect(redefined?.objective).toBe('Ship the plan feature');
    expect(redefined?.doneWhen).toBe('the tests pass');
    expect(redefined?.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(redefined?.updatedAt).not.toBe('2026-01-01T00:00:00.000Z');
  });

  it('changes status and note, and ignores statuses it does not know', () => {
    expect(setGoal(goal(), { objective: 'Ship the queue', status: 'blocked', note: 'waiting on review' })).toMatchObject({
      status: 'blocked',
      note: 'waiting on review',
    });
    expect(setGoal(goal(), { objective: 'Ship the queue', status: 'nonsense' })?.status).toBe('active');
  });

  it('clips absurdly long text instead of storing it', () => {
    const long = setGoal(null, { objective: 'x'.repeat(900), doneWhen: 'y'.repeat(900) });
    expect(long?.objective).toHaveLength(500);
    expect(long?.doneWhen).toHaveLength(300);
  });
});

describe('the todo list', () => {
  const previous: TodoItem[] = [
    { id: 'td_a', content: 'Read the code', status: 'completed' },
    { id: 'td_b', content: 'Make the change', status: 'in_progress' },
  ];

  it('keeps the id of a step that is written again', () => {
    const next = setTodos(previous, [
      { content: 'Read the code', status: 'completed' },
      { content: 'Make the change', status: 'completed' },
      { content: 'Verify and report', status: 'pending' },
    ]);
    expect(next.map((item) => item.content)).toEqual(['Read the code', 'Make the change', 'Verify and report']);
    expect(next[0]!.id).toBe('td_a');
    expect(next[1]!.id).toBe('td_b');
    expect(next[2]!.id).toMatch(/^td_/);
  });

  it('keeps exactly one step in progress', () => {
    const next = setTodos([], [
      { content: 'one', status: 'in_progress' },
      { content: 'two', status: 'in_progress' },
    ]);
    expect(next.map((item) => item.status)).toEqual(['in_progress', 'pending']);
  });

  it('drops empty steps and caps the list', () => {
    const next = setTodos([], [{ content: '  ' }, ...Array.from({ length: MAX_TODOS + 5 }, (_, index) => ({ content: `step ${index}` }))]);
    expect(next).toHaveLength(MAX_TODOS);
    expect(next.every((item) => item.content.length > 0)).toBe(true);
  });

  it('leaves the list alone when the agent sends something that is not a list', () => {
    expect(setTodos(previous, null)).toBe(previous);
    expect(setTodos(previous, 'nope')).toBe(previous);
  });
});

describe('reading a stored plan', () => {
  it('tolerates missing or broken values', () => {
    expect(sanitizePlan(undefined)).toEqual(emptyPlan());
    expect(sanitizePlan({ goal: { objective: '  ' }, todos: 'x' })).toEqual(emptyPlan());
  });

  it('round-trips a valid plan', () => {
    const stored = {
      goal: goal(),
      todos: [{ id: 'td_a', content: 'Read the code', status: 'completed' as const }],
    };
    expect(sanitizePlan(stored)).toEqual(stored);
  });

  it('repairs a second in-progress item on read', () => {
    const plan = sanitizePlan({ todos: [{ content: 'a', status: 'in_progress' }, { content: 'b', status: 'in_progress' }] });
    expect(plan.todos.map((item) => item.status)).toEqual(['in_progress', 'pending']);
  });
});

describe('progress and the model-facing summary', () => {
  const plan = {
    goal: goal(),
    todos: [
      { id: 'td_a', content: 'Read the code', status: 'completed' as const },
      { id: 'td_b', content: 'Make the change', status: 'in_progress' as const },
      { id: 'td_c', content: 'Verify', status: 'pending' as const },
    ],
  };

  it('counts completed steps', () => {
    expect(planProgress(plan)).toEqual({ done: 1, total: 3 });
    expect(planProgress(emptyPlan())).toEqual({ done: 0, total: 0 });
  });

  it('describes the plan the way the agent will read it back', () => {
    const text = describePlan(plan);
    expect(text).toContain('Goal (active): Ship the queue');
    expect(text).toContain('Done when: the tests pass');
    expect(text).toContain('Todos (1/3 done):');
    expect(text).toContain('- [x] Read the code');
    expect(text).toContain('- [>] Make the change');
    expect(text).toContain('- [ ] Verify');
  });
});

describe('a goal changed under a todo list', () => {
  const goal = (objective: string, status: 'active' | 'done' | 'blocked' = 'active') => setGoal(null, { objective, status });
  const todos = (...states: Array<'pending' | 'in_progress' | 'completed'>) => states.map((status, index) => ({ id: `td${index}`, content: `step ${index}`, status }));

  it('tells the agent to rewrite a list that belongs to the old goal', () => {
    expect(staleTodoNote(goal('Old'), goal('New'), todos('completed', 'pending'))).toMatch(/call todo_write now to rewrite it/);
    expect(staleTodoNote(null, goal('First'), todos('pending'))).toMatch(/1 todo step is still open/);
  });

  it('stays quiet when the list has nothing open, the goal is the same, or it was cleared', () => {
    expect(staleTodoNote(goal('Old'), goal('New'), todos('completed'))).toBe('');
    expect(staleTodoNote(goal('Old'), goal('Old'), todos('pending'))).toBe('');
    expect(staleTodoNote(goal('Old'), null, todos('pending'))).toBe('');
    expect(staleTodoNote(goal('Old'), goal('New'), [])).toBe('');
  });

  it('asks for the open steps to be closed when the goal ends with some left', () => {
    expect(staleTodoNote(goal('Same'), goal('Same', 'done'), todos('completed', 'in_progress', 'pending'))).toMatch(/now done, but 2 todo steps are still open/);
  });
});

describe('a session name from the goal', () => {
  it('keeps a short goal as it is', () => {
    expect(shortTitle('Ship the queue')).toBe('Ship the queue');
  });

  it('drops filler and cuts a long goal at a word boundary', () => {
    const name = shortTitle('Please make sure that the session name follows the goal of the visible plan whenever it changes');
    expect(name.length).toBeLessThanOrEqual(SHORT_TITLE_MAX);
    expect(name.startsWith('Session name follows')).toBe(true);
    expect(name.endsWith('…')).toBe(true);
    expect(name).not.toMatch(/\s…$/);
  });
});

describe('PlanWatch: a goal changed under a todo list nobody rewrote', () => {
  const goalOf = (objective: string) => setGoal(null, { objective });
  const planOf = (objective: string, ...states: Array<'pending' | 'in_progress' | 'completed'>) => ({
    goal: goalOf(objective),
    todos: states.map((status, index) => ({ id: `td${index}`, content: `step ${index}`, status })),
  });

  it('asks for a rewrite, once, when the turn ended with the goal changed and old steps open', () => {
    const watch = new PlanWatch();
    watch.todosWritten();
    watch.goalSet(goalOf('Old'), goalOf('New'));
    expect(watch.nudge(planOf('New', 'completed', 'pending'))).toMatch(/1 open step from the old goal.*todo_write/);
    expect(watch.nudge(planOf('New', 'completed', 'pending'))).toBeNull();
  });

  it('is satisfied by a todo_write after the change, in the same turn or a later one', () => {
    const watch = new PlanWatch();
    watch.goalSet(goalOf('Old'), goalOf('New'));
    watch.todosWritten();
    expect(watch.nudge(planOf('New', 'in_progress', 'pending'))).toBeNull();
  });

  it('stays quiet for a first goal, a status change, a cleared goal and a list with nothing open', () => {
    const first = new PlanWatch();
    first.todosWritten();
    first.goalSet(null, goalOf('First'));
    expect(first.nudge(planOf('First', 'pending'))).toBeNull();

    const status = new PlanWatch();
    status.goalSet(goalOf('Same'), goalOf('Same'));
    expect(status.nudge(planOf('Same', 'pending'))).toBeNull();

    const cleared = new PlanWatch();
    cleared.goalSet(goalOf('Old'), goalOf('New'));
    cleared.goalSet(goalOf('New'), null);
    expect(cleared.nudge({ goal: null, todos: planOf('x', 'pending').todos })).toBeNull();

    const done = new PlanWatch();
    done.goalSet(goalOf('Old'), goalOf('New'));
    expect(done.nudge(planOf('New', 'completed', 'completed'))).toBeNull();
    expect(done.nudge(planOf('New'))).toBeNull();
  });

  it('asks again for a second change of goal', () => {
    const watch = new PlanWatch();
    watch.goalSet(goalOf('A'), goalOf('B'));
    expect(watch.nudge(planOf('B', 'pending'))).not.toBeNull();
    watch.goalSet(goalOf('B'), goalOf('C'));
    expect(watch.nudge(planOf('C', 'pending'))).not.toBeNull();
  });
});

describe('the stale-plan nudge: work done while the visible plan is empty or finished', () => {
  const work = (overrides: Partial<PlanWork> = {}): PlanWork => ({ toolCalls: 0, started: 0, messaged: 0, ...overrides });
  const soon = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', doneWhen: null, note: null };
  const planWith = (status: SessionGoal['status'], todos = 0) => ({
    goal: goal({ status, ...soon }),
    todos: Array.from({ length: todos }, (unused, index): TodoItem => ({ id: `td${index}`, content: `step ${index}`, status: 'completed' })),
  });

  it('nudges when a turn delegated while showing no plan at all', () => {
    const nudge = stalePlanNudge(emptyPlan(), work({ started: 1, toolCalls: 1 }));
    expect(nudge).toMatch(/started 1 session/);
    expect(nudge).toMatch(/you show the user no plan/);
    expect(nudge).toMatch(/set_goal.*todo_write/);
  });

  it('nudges when a long turn ran with the goal marked done or blocked', () => {
    expect(stalePlanNudge(planWith('done', 2), work({ toolCalls: PLAN_STALE_TOOL_CALLS }))).toMatch(/still marked done/);
    expect(stalePlanNudge(planWith('blocked'), work({ toolCalls: 5 }))).toMatch(/still marked blocked/);
  });

  it('says what the turn did', () => {
    const nudge = stalePlanNudge(planWith('done'), work({ started: 2, messaged: 1, toolCalls: 4 }));
    expect(nudge).toMatch(/started 2 sessions, messaged 1 other session, ran 4 tools/);
  });

  it('stays quiet for a turn that wrote the plan, an active goal, a short turn and a one-tool question', () => {
    expect(stalePlanNudge(planWith('done'), work({ toolCalls: 6, planned: true }))).toBeNull();
    expect(stalePlanNudge(planWith('active', 1), work({ toolCalls: 9 }))).toBeNull();
    expect(stalePlanNudge(emptyPlan(), work({ toolCalls: PLAN_STALE_TOOL_CALLS - 1 }))).toBeNull();
    expect(stalePlanNudge(emptyPlan(), work({ toolCalls: 1 }))).toBeNull();
    expect(stalePlanNudge(emptyPlan(), work())).toBeNull();
  });

  it('asks for a re-evaluation when a turn did work and left todo steps open without touching the list', () => {
    const open = { goal: goal({ status: 'active', ...soon }), todos: [
      { id: 'a', content: 'one', status: 'completed' },
      { id: 'b', content: 'two', status: 'in_progress' },
      { id: 'c', content: 'three', status: 'pending' },
    ] satisfies TodoItem[] };
    expect(stalePlanNudge(open, work({ toolCalls: 1 }))).toMatch(/2 steps are still not completed.*todo_write/s);
    expect(stalePlanNudge({ goal: null, todos: open.todos.slice(1, 2) }, work({ messaged: 1 }))).toMatch(/1 step is still not completed/);
    expect(stalePlanNudge(open, work({ toolCalls: 4, planned: true }))).toBeNull();
    expect(stalePlanNudge(open, work())).toBeNull();
  });
});
