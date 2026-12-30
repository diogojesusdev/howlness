import { describe, expect, it, vi } from 'vitest';
import { createCustomTools, type SessionBridge, type ToolHost } from '../src/pi/tools.js';
import { CoordinationLimits, SECOND_START, TOO_MANY_ARCHIVES } from '../src/coordination.js';

type Tools = ReturnType<typeof createCustomTools>;

const catalog = {
  presets: [{ id: 'developer', name: 'Developer', description: 'implements a change' }],
  skills: [{ name: 'ui-check', description: 'checks a UI in the browser' }],
};

function makeBridge(overrides: Partial<SessionBridge> = {}): SessionBridge {
  return {
    startSession: vi.fn(async () => 's1'),
    messageSession: vi.fn(async () => 'started' as const),
    stopSession: vi.fn(async ({ sessionId }: { sessionId: string }) => ({ id: sessionId, title: 'Other work' })),
    renameSession: vi.fn(),
    archiveSessions: vi.fn(),
    sessionRoster: () => [{ id: 's2', title: 'Other work', state: 'idle', branch: null }],
    sessionCatalog: () => catalog,
    ...overrides,
  };
}

function makeHost(sessions?: SessionBridge): ToolHost {
  return {
    askUser: async () => 'yes',
    suggestNextSteps: () => undefined,
    linkSessions: () => undefined,
    spawnSubagent: async () => ({ childId: 'child', ok: true, text: 'done' }),
    sessions,
  };
}

function findTool(tools: Tools, name: string) {
  const found = tools.find((entry) => entry.name === name);
  if (!found) throw new Error(`missing tool ${name}`);
  return found;
}

const outputOf = (result: unknown): string => {
  const content = (result as { content?: Array<{ text?: string }> }).content ?? [];
  return content.map((part) => part.text ?? '').join('\n');
};

describe('session tools', () => {
  it('sets the goal and the steps in one set_goal call, and passes advance to todo_tick', async () => {
    const calls: string[] = [];
    const plan = { goal: null, todos: [{ id: 'a', content: 'One', status: 'in_progress' as const }] };
    const host: ToolHost = {
      ...makeHost(),
      plan: {
        setGoal: (input) => { calls.push(`goal:${input.objective}`); return { plan, text: 'ok' }; },
        writeTodos: (todos) => { calls.push(`todos:${todos.length}`); return { plan, text: 'ok' }; },
        tickTodo: (input) => { calls.push(`tick:${String(input.advance)}`); return { plan, text: 'ok' }; },
      },
    };
    const tools = createCustomTools(host);
    expect(findTool(tools, 'set_goal').parameters.properties).toHaveProperty('todos');
    expect(findTool(tools, 'todo_tick').parameters.properties).toHaveProperty('advance');
    const out = await findTool(tools, 'set_goal').execute('c1', { objective: 'Ship it', todos: [{ content: 'One' }, { content: 'Two' }] } as never, undefined, undefined, undefined as never);
    expect(calls).toEqual(['goal:Ship it', 'todos:2']);
    expect(outputOf(out)).toContain('Goal set.');
    await findTool(tools, 'todo_tick').execute('c2', { step: 1, status: 'completed', advance: false } as never, undefined, undefined, undefined as never);
    expect(calls[2]).toBe('tick:false');
    // Without steps it is the plain goal call it always was.
    calls.length = 0;
    await findTool(tools, 'set_goal').execute('c3', { objective: 'Only a goal' } as never, undefined, undefined, undefined as never);
    expect(calls).toEqual(['goal:Only a goal']);
  });

  it('tells every delegation tool to quote the user\'s request verbatim, attributed, with unseen files named', () => {
    const tools = createCustomTools(makeHost(makeBridge()));
    for (const name of ['task', 'start_session', 'message_session'] as const) {
      const description = findTool(tools, name).description;
      for (const phrase of ['does not see', 'verbatim', 'quoted and attributed', 'never just a paraphrase', 'attachments']) {
        expect(description, `${name}: ${phrase}`).toContain(phrase);
      }
      expect(description).toContain('The user asked, verbatim: "…"');
    }
    // The whole-request field descriptions carry the same rule.
    expect(findTool(tools, 'task').parameters.properties.task.description).toContain('verbatim');
    expect(findTool(tools, 'start_session').parameters.properties.prompt.description).toContain('verbatim');
    expect(findTool(tools, 'message_session').parameters.properties.text.description).toContain('verbatim');
    expect(findTool(tools, 'message_session').parameters.properties.text.description).toContain('cannot see');
  });

  it('runs ask_user alone, so the other tool calls of the message cannot carry on past an open question', () => {
    expect(findTool(createCustomTools(makeHost()), 'ask_user').executionMode).toBe('sequential');
  });

  it('folds a question\'s technical details into its context as a collapsed block', async () => {
    const asked: Array<string | undefined> = [];
    const host: ToolHost = { ...makeHost(), askUser: async (input) => { asked.push(...input.questions.map((item) => item.context)); return { text: 'ok', images: [] }; } };
    const ask = findTool(createCustomTools(host), 'ask_user');
    await ask.execute('c1', { questions: [
      { question: 'A?', context: 'Plain.', details: 'In `a.ts`:\n~~~~\ncode\n~~~~' },
      { question: 'B?', details: 'Only details' },
      { question: 'C?', context: 'Only context' },
      { question: 'D?', details: '  ' },
    ] });
    expect(asked).toEqual([
      'Plain.\n\n~~~~~howl-details\ntitle: Technical details\n---\nIn `a.ts`:\n~~~~\ncode\n~~~~\n~~~~~',
      '~~~howl-details\ntitle: Technical details\n---\nOnly details\n~~~',
      'Only context',
      undefined,
    ]);
  });

  it('runs ask_user_secret alone and hands the names and descriptions to the host, capping the batch at five', async () => {
    const asked: Array<{ entries: Array<{ name: string; description: string }> }> = [];
    const host: ToolHost = {
      ...makeHost(),
      askSecret: async (input) => {
        asked.push(input);
        return { text: 'In this workspace\'s secrets now: `E2E_TEST_PASSWORD`.' };
      },
    };
    const tool = findTool(createCustomTools(host), 'ask_user_secret');
    expect(tool.executionMode).toBe('sequential');
    expect(tool.description).toContain('never ask the user to paste a secret into the chat');
    const entries = Array.from({ length: 6 }, (_, index) => ({ name: `SECRET_${index}`, description: `secret ${index}` }));
    const reply = outputOf(await tool.execute('c', { secrets: entries }));
    expect(asked).toHaveLength(1);
    expect(asked[0]!.entries).toEqual(entries.slice(0, 5));
    expect(reply).toContain('In this workspace\'s secrets now: `E2E_TEST_PASSWORD`.');
    expect(reply).toContain('at most 5 secrets');
    expect(outputOf(await tool.execute('c2', { secrets: [] }))).toContain('Not asked');
    expect(outputOf(await tool.execute('c3', { secrets: [{ name: '  ', description: 'x' }] }))).toContain('Not asked');
    const refusing: ToolHost = { ...makeHost(), askSecret: async () => { throw new Error('TOKEN needs a short description of what it is for'); } };
    expect(outputOf(await findTool(createCustomTools(refusing), 'ask_user_secret').execute('c4', { secrets: [{ name: 'TOKEN', description: '' }] })))
      .toContain('Not asked: TOKEN needs a short description');
  });

  describe('who a question goes to', () => {
    it('names the session that started this one and passes ask=parent through', async () => {
      const asked: Array<Record<string, unknown>> = [];
      const host: ToolHost = {
        ...makeHost(),
        askParent: { id: 'p1', title: 'Launcher' },
        askUser: async (input) => {
          asked.push(input as unknown as Record<string, unknown>);
          return { text: 'The session "Launcher" answered: main', images: [] };
        },
      };
      const tools = createCustomTools(host);
      const ask = findTool(tools, 'ask_user');
      expect(ask.description).toContain('started by "Launcher" (p1)');
      expect(ask.parameters.properties.ask.enum).toEqual(['user', 'parent']);
      const reply = outputOf(await ask.execute('c', { question: 'Which branch?', choices: ['main'], ask: 'parent' }));
      expect(reply).toBe('The session "Launcher" answered: main');
      expect(asked[0]).toMatchObject({ ask: 'parent', questions: [{ question: 'Which branch?', choices: ['main'], allowFreeform: true }] });
      // Without a parent the ask still works: the user is the one who answers.
      expect(createCustomTools(makeHost()).find((tool) => tool.name === 'ask_user')?.description).not.toContain('ask: "parent"');
      expect(host.answerQuestion).toBeUndefined();
      expect(createCustomTools(makeHost()).some((tool) => tool.name === 'answer_question')).toBe(false);
    });

    it('answers a launched session\'s question with answer_question', async () => {
      const calls: Array<{ sessionId: string; answer: string }> = [];
      const host: ToolHost = {
        ...makeHost(),
        answerQuestion: async (input) => {
          calls.push(input);
          return `Answered it: ${input.answer}`;
        },
      };
      const answer = findTool(createCustomTools(host), 'answer_question');
      expect(outputOf(await answer.execute('c', { session_id: 'howlness://session/child-1', answer: 'Use main' }))).toBe('Answered it: Use main');
      expect(calls).toEqual([{ sessionId: 'child-1', answer: 'Use main' }]);
      expect(outputOf(await answer.execute('c', { answer: 'Use main' }))).toMatch(/^Not answered: give the session_id/);
    });
  });

  describe('question batches', () => {
    it('asks a lone question as a batch of one, exactly as before', async () => {
      const asked: Array<Record<string, unknown>> = [];
      const host: ToolHost = {
        ...makeHost(),
        askUser: async (input) => {
          asked.push(input as unknown as Record<string, unknown>);
          return { text: 'The user answered: the focused change', images: [] };
        },
      };
      const reply = outputOf(await findTool(createCustomTools(host), 'ask_user').execute('c', {
        question: 'Which approach?',
        context: 'Two ways to do it.',
        choices: ['Focused (recommended)', 'Broad'],
        allow_freeform: false,
      }));
      expect(reply).toBe('The user answered: the focused change');
      expect(asked[0]).toEqual({
        ask: 'user',
        questions: [{ question: 'Which approach?', context: 'Two ways to do it.', choices: ['Focused (recommended)', 'Broad'], allowFreeform: false }],
      });
    });

    it('asks up to four questions in one call and passes the batch through', async () => {
      const asked: Array<{ questions: Array<{ question: string; choices: string[] }> }> = [];
      const host: ToolHost = {
        ...makeHost(),
        askUser: async (input) => {
          asked.push(input);
          return { text: 'The user answered these 2 questions: …', images: [] };
        },
      };
      const ask = findTool(createCustomTools(host), 'ask_user');
      expect(ask.description).toContain('up to 4 questions in one batch');
      expect((ask.parameters.properties.questions as { items: { required: string[] } }).items.required).toEqual(['question']);
      const reply = outputOf(await ask.execute('c', {
        questions: [
          { question: 'Which approach?', choices: ['Focused (recommended)'] },
          { question: 'When should it ship?' },
          { question: '   ' },
        ],
      }));
      expect(reply).toBe('The user answered these 2 questions: …');
      expect(asked[0].questions).toEqual([
        { question: 'Which approach?', context: undefined, choices: ['Focused (recommended)'], allowFreeform: true },
        { question: 'When should it ship?', context: undefined, choices: [], allowFreeform: true },
      ]);
      // More than four are cut, and the agent hears that they were not asked.
      const capped = outputOf(await ask.execute('c', {
        questions: [1, 2, 3, 4, 5].map((index) => ({ question: `Question ${index}` })),
      }));
      expect(asked[1].questions).toHaveLength(4);
      expect(capped).toContain('the rest were not asked');
    });

    it('answers nothing when the call names no question', async () => {
      const host: ToolHost = { ...makeHost(), askUser: async () => ({ text: 'should not run', images: [] }) };
      expect(outputOf(await findTool(createCustomTools(host), 'ask_user').execute('c', { questions: [{ question: '  ' }] })))
        .toMatch(/^Not asked: give a question/);
    });

    it('folds a batch to one question when it goes to the parent, and says so', async () => {
      const asked: Array<{ questions: Array<{ question: string }> }> = [];
      const host: ToolHost = {
        ...makeHost(),
        askParent: { id: 'p1', title: 'Launcher' },
        askUser: async (input) => {
          asked.push(input);
          return { text: 'The session "Launcher" answered: main', images: [] };
        },
      };
      const reply = outputOf(await findTool(createCustomTools(host), 'ask_user').execute('c', {
        questions: [{ question: 'Which branch?' }, { question: 'Which commit?' }],
        ask: 'parent',
      }));
      expect(asked[0].questions).toHaveLength(1);
      expect(asked[0].questions[0].question).toBe('Which branch?');
      expect(reply).toBe('The session "Launcher" answered: main\n\nOnly the first question was asked: ask: "parent" answers one question per call. Ask the others in a later call.');
    });
  });

  describe('suggest_next_steps', () => {
    it('advertises only the typed action shape, never the deprecated step fields', () => {
      const tool = findTool(createCustomTools(makeHost()), 'suggest_next_steps');
      const items = (tool.parameters as { properties: { steps: { items: { properties: Record<string, { description?: string }>; required: string[] } } } }).properties.steps.items;
      expect(Object.keys(items.properties).sort()).toEqual(['action', 'group', 'hint', 'label']);
      expect(items.required).toEqual(['label', 'action']);
      expect(items.properties.action!.description).toContain('start_session');
      expect(items.properties.action!.description).toContain('"prompt"');
      expect(tool.description).toContain('{"label":');
      expect(tool.description).toContain('action.prompt');
    });

    it('names the exact path, accepted fields and unexpected fields when a step is invalid', async () => {
      const tool = findTool(createCustomTools(makeHost()), 'suggest_next_steps');
      const reply = outputOf(await tool.execute('bad', {
        steps: [{ label: 'Fix', action: { kind: 'start_session', preset: 'developer', prompt_contents: 'x', prompt_raw: 'y' } }],
      }));
      expect(reply).toContain('steps[0].action');
      expect(reply).toContain('start_session: "prompt" is required');
      expect(reply).toContain('accepted fields for start_session: prompt (required), title, model, preset, worktree');
      expect(reply).toContain('unexpected fields: prompt_contents, prompt_raw');
    });

    it('tells the model to write its reply after the call while one is owed, and never says it is already shown', async () => {
      const step = { label: 'Run the tests', action: { kind: 'run_check', check: 'test' } };
      for (const replyOwed of [true, false]) {
        const tool = findTool(createCustomTools({ ...makeHost(), suggestNextSteps: () => ({ replyOwed }) }), 'suggest_next_steps');
        for (const steps of [[], [step]]) {
          const reply = outputOf(await tool.execute('c', { steps }));
          expect(reply).not.toContain('under your reply');
          expect(reply.includes('write your complete final reply')).toBe(replyOwed);
        }
      }
      // A host that does not report it (older hosts, tests) keeps the plain result.
      const plain = outputOf(await findTool(createCustomTools({ ...makeHost(), suggestNextSteps: () => undefined }), 'suggest_next_steps').execute('c', { steps: [] }));
      expect(plain).toBe('Next-step check complete. No buttons were shown.');
      const stands = outputOf(await findTool(createCustomTools({ ...makeHost(), suggestNextSteps: () => ({ replyOwed: false, replyStands: true }) }), 'suggest_next_steps').execute('c', { steps: [] }));
      expect(stands).toContain('Your reply above stands');
      expect(stands).not.toContain('write your complete final reply');
    });

    it('accepts an explicit empty decision but not missing or invalid steps', async () => {
      const decisions: unknown[][] = [];
      const tool = findTool(createCustomTools({ ...makeHost(), suggestNextSteps: (steps) => void decisions.push(steps) }), 'suggest_next_steps');
      expect(outputOf(await tool.execute('empty', { steps: [] }))).toContain('Next-step check complete');
      expect(outputOf(await tool.execute('missing', {}))).toContain('Fix and call again');
      expect(outputOf(await tool.execute('invalid', { steps: [{ label: 'Bad', action: { kind: 'bad' } }] }))).toContain('Fix and call again');
      expect(decisions).toEqual([[]]);
    });

    it('drops a "start a session" step from a regular session and keeps it for a Workspace Master', async () => {
      const steps = [
        { label: 'Fix it in a new session', action: { kind: 'start_session', prompt: 'Implement the fix', worktree: true } },
        { label: 'Legacy new session', prompt: 'Implement the fix', kind: 'session' },
        { label: 'Run the tests', action: { kind: 'run_check', check: 'test' } },
      ];
      for (const [bridge, labels] of [
        [undefined, ['Run the tests']],
        [makeBridge(), ['Run the tests']],
        [makeBridge({ coordinator: true }), ['Fix it in a new session', 'Legacy new session']],
      ] as const) {
        const shown: Array<Array<{ label: string }>> = [];
        const host = { ...makeHost(bridge), suggestNextSteps: (items: unknown[]) => void shown.push(items as Array<{ label: string }>) };
        const reply = outputOf(await findTool(createCustomTools(host), 'suggest_next_steps').execute('c', { steps }));
        expect(shown[0].map((step) => step.label)).toEqual(labels);
        if (labels.length === 1) expect(reply).toContain('starting a new session is for Workspace Masters');
      }
    });

    it('tells a regular session that starting a new session is for Workspace Masters, and leaves a Workspace Master\'s tool as it was', () => {
      const note = 'is for Workspace Masters only';
      for (const bridge of [undefined, makeBridge()]) {
        expect(findTool(createCustomTools(makeHost(bridge)), 'suggest_next_steps').description).toContain(note);
        expect(findTool(createCustomTools(makeHost(bridge)), 'suggest_next_steps').description).toContain('replaces the block already shown');
      }
      const lead = findTool(createCustomTools(makeHost(makeBridge({ coordinator: true }))), 'suggest_next_steps');
      expect(lead.description).not.toContain(note);
      // Both still list the registry, so a step that starts a session stays valid for the lead.
      for (const bridge of [undefined, makeBridge({ coordinator: true })]) {
        expect(findTool(createCustomTools(makeHost(bridge)), 'suggest_next_steps').description).toContain('- start_session (');
      }
    });

    it('shows validated actions and tells the model what it dropped', async () => {
      const shown: unknown[][] = [];
      const host = { ...makeHost(), suggestNextSteps: (steps: unknown[]) => void shown.push(steps), sessionExists: (id: string) => id === 'a' };
      const tool = findTool(createCustomTools(host), 'suggest_next_steps');
      const ok = outputOf(await tool.execute('c1', { steps: [
        { label: 'Verify', action: { kind: 'run_check', check: 'verify' } },
        { label: 'Bad', action: { kind: 'run_check', check: 'rm -rf /' } },
        { label: 'Ghost', action: { kind: 'open_session', session_id: 'zzz' } },
      ] }));
      expect(shown).toHaveLength(1);
      expect((shown[0] as Array<{ label: string }>).map((step) => step.label)).toEqual(['Verify']);
      expect(ok).toContain('1 next step saved');
      expect(ok).toContain('must be one of');
      expect(ok).toContain('no session "zzz"');
      const none = outputOf(await tool.execute('c2', { steps: [{ label: 'x', action: { kind: 'nope' } }] }));
      expect(none).toContain('No next steps were shown');
      expect(shown).toHaveLength(1);
    });
  });

  describe('inter-session primitives', () => {
    function full(overrides: Partial<SessionBridge> = {}) {
      const limits = new CoordinationLimits();
      limits.begin('me');
      const bridge = makeBridge({
        claim: (action, count) => limits.claim('me', action, { count }),
        release: (action, count) => limits.release('me', action, count),
        readSession: vi.fn(async ({ sessionId, part }: { sessionId: string; part: string }) => `${part} of ${sessionId}`),
        readSessionArtifact: vi.fn(async ({ artifactId }: { artifactId?: string }) => (artifactId ? `text of ${artifactId}` : 'list')),
        waitForSession: vi.fn(async ({ until }: { until: string }) => `waited ${until}`),
        watchSession: vi.fn(async () => 'Watching'),
        configureSession: vi.fn(async () => 'Changed'),
        sessionCatalog: () => ({ ...catalog, models: ['mock/mock-coder'], efforts: ['low', 'high'], modes: ['normal'], backends: ['openrouter'] }),
        ...overrides,
      });
      return { bridge, tools: createCustomTools(makeHost(bridge)) };
    }

    it('gives every session the read, wait, watch and configure tools', () => {
      const { tools } = full();
      for (const name of ['read_session', 'read_session_artifacts', 'wait_for_session', 'watch_session', 'configure_session']) {
        expect(tools.some((entry) => entry.name === name)).toBe(true);
      }
    });

    it('reads a session by id or by the copied link, with sane limits', async () => {
      const { bridge, tools } = full();
      expect(outputOf(await findTool(tools, 'read_session').execute('c', { session_id: 'howlness://session/s2', part: 'transcript', limit: 9999 }))).toBe('transcript of s2');
      expect(bridge.readSession).toHaveBeenCalledWith({ sessionId: 's2', part: 'transcript', limit: 200, before: undefined });
      expect(outputOf(await findTool(tools, 'read_session').execute('c', { session_id: 's2', part: 'bogus' }))).toBe('summary of s2');
      expect(outputOf(await findTool(tools, 'read_session').execute('c', { session_id: 'not an id' }))).toMatch(/^Not read: give session_id/);
      expect(outputOf(await findTool(tools, 'read_session_artifacts').execute('c', { session_id: 's2', artifact_id: 'art1', max_chars: 1e9 }))).toBe('text of art1');
      expect(bridge.readSessionArtifact).toHaveBeenCalledWith({ sessionId: 's2', artifactId: 'art1', offset: 0, maxChars: 100_000 });
    });

    it('waits with a bounded timeout, and refuses until=text without text', async () => {
      const { bridge, tools } = full();
      expect(outputOf(await findTool(tools, 'wait_for_session').execute('c', { session_id: 's2', timeout_seconds: 30 }))).toBe('waited idle');
      expect(bridge.waitForSession).toHaveBeenCalledWith({ sessionId: 's2', until: 'idle', text: undefined, timeoutSeconds: 30, reason: undefined }, undefined);
      await findTool(tools, 'wait_for_session').execute('c', { session_id: 's2', until: 'turn_end', timeout_seconds: 99999, reason: 'the report it must quote' });
      expect(bridge.waitForSession).toHaveBeenLastCalledWith(
        { sessionId: 's2', until: 'turn_end', text: undefined, timeoutSeconds: 1800, reason: 'the report it must quote' }, undefined,
      );
      expect(outputOf(await findTool(tools, 'wait_for_session').execute('c', { session_id: 's2', until: 'text' }))).toMatch(/needs the text/);
      // Five waits per turn: the sixth is refused before it blocks anything.
      for (let index = 0; index < 3; index += 1) await findTool(tools, 'wait_for_session').execute('c', { session_id: 's2', timeout_seconds: 30 });
      expect(outputOf(await findTool(tools, 'wait_for_session').execute('c', { session_id: 's2', timeout_seconds: 30 }))).toMatch(/^Not waited: 5 waits were already made/);
    });

    it('refuses a long wait that does not say why, and takes a short one without a reason', async () => {
      const { bridge, tools } = full();
      // The default and any long timeout hold the turn for minutes: they need the reason, and are refused before the wait.
      const refused = outputOf(await findTool(tools, 'wait_for_session').execute('c', { session_id: 's2' }));
      expect(refused).toMatch(/^Not waited: A wait above 120 s must give its reason/);
      expect(refused).toContain('end your turn');
      expect(bridge.waitForSession).not.toHaveBeenCalled();
      expect(outputOf(await findTool(tools, 'wait_for_session').execute('c', { session_id: 's2', timeout_seconds: 120 }))).toBe('waited idle');
      expect(bridge.waitForSession).toHaveBeenLastCalledWith({ sessionId: 's2', until: 'idle', text: undefined, timeoutSeconds: 120, reason: undefined }, undefined);
      // A blank reason is no reason.
      expect(outputOf(await findTool(tools, 'wait_for_session').execute('c', { session_id: 's2', reason: '   ' }))).toMatch(/^Not waited: A wait above 120 s must give its reason/);
      // A refused wait does not consume the turn's budget: the five waits it allows are still there.
      expect(outputOf(await findTool(tools, 'wait_for_session').execute('c', { session_id: 's2', reason: 'its verdict' }))).toBe('waited idle');
      for (let index = 0; index < 3; index += 1) {
        expect(outputOf(await findTool(tools, 'wait_for_session').execute('c', { session_id: 's2', reason: 'its verdict' }))).toBe('waited idle');
      }
      expect(outputOf(await findTool(tools, 'wait_for_session').execute('c', { session_id: 's2', reason: 'its verdict' }))).toMatch(/^Not waited: 5 waits were already made/);
    });

    it('messages any session with notify_me, and says how the answer comes back', async () => {
      const { bridge, tools } = full();
      const sent = outputOf(await findTool(tools, 'message_session').execute('c', { session_id: 'howlness:session/s7', text: 'Check the parser', notify_me: true }));
      expect(bridge.messageSession).toHaveBeenCalledWith({ sessionId: 's7', text: 'Check the parser', notifyMe: true, immediate: false, notes: [] });
      expect(sent).toMatch(/arrives as your next message/);
      const plain = outputOf(await findTool(tools, 'message_session').execute('c', { session_id: 's8', text: 'FYI' }));
      expect(plain).toMatch(/wait_for_session/);
    });

    it('distinguishes scheduled steering, private receipt, and starting a turn', async () => {
      const steer = full({ messageSession: vi.fn(async () => 'steer' as const) });
      expect(outputOf(await findTool(steer.tools, 'message_session').execute('c', { session_id: 's7', text: 'Use the other approach', immediate: true })))
        .toMatch(/^Steered: the text is scheduled for the running turn/);
      expect(steer.bridge.messageSession).toHaveBeenCalledWith({ sessionId: 's7', text: 'Use the other approach', notifyMe: false, immediate: true, notes: [] });
      const queued = full({ messageSession: vi.fn(async () => 'queued' as const) });
      expect(outputOf(await findTool(queued.tools, 'message_session').execute('c', { session_id: 's7', text: 'Later' , immediate: true })))
        .toMatch(/^Received in the target session's private inbox\. The model has not read it yet/);
      const started = full({ messageSession: vi.fn(async () => 'started' as const) });
      expect(outputOf(await findTool(started.tools, 'message_session').execute('c', { session_id: 's7', text: 'Now', immediate: true })))
        .toMatch(/^Message sent\./);
      expect(outputOf(await findTool(queued.tools, 'message_session').execute('c', { session_id: 's7', text: 'FYI' })))
        .toMatch(/^Received in the target session's private inbox/);
    });

    it('warns when the messaged session runs an agent that cannot do everything', async () => {
      const roster = () => [{ id: 's7', title: 'Find the cause', state: 'idle', preset: 'explorer', limits: ['cannot change files', 'cannot run commands'] }];
      const { tools } = full({ sessionRoster: roster });
      const sent = outputOf(await findTool(tools, 'message_session').execute('c', { session_id: 's7', text: 'Now fix it' }));
      expect(sent).toMatch(/explorer agent, which cannot change files and cannot run commands/);
      expect(outputOf(await findTool(tools, 'list_sessions').execute('c', {}))).toContain('explorer (cannot change files, cannot run commands)');
      expect(outputOf(await findTool(full().tools, 'message_session').execute('c', { session_id: 's2', text: 'FYI' }))).not.toMatch(/Careful/);
    });

    it('stops a working session by id or link, and reports a refusal as the engine phrased it', async () => {
      const { bridge, tools } = full({ stopSession: vi.fn(async () => ({ id: 't1', title: 'Slow session' })) });
      expect(outputOf(await findTool(tools, 'stop_session').execute('c', { session_id: 'howlness:session/t1' })))
        .toBe('Stopped "Slow session" (t1). Its uncommitted work stays in its worktree; the turn\'s in-flight reasoning is lost. Message it again when you know what to do.');
      expect(bridge.stopSession).toHaveBeenCalledWith({ sessionId: 't1' });
      expect(outputOf(await findTool(tools, 'stop_session').execute('c', { session_id: 'not a link' }))).toMatch(/^Not stopped: give session_id/);
      const refusing = full({ stopSession: vi.fn(async () => { throw new Error('it is not running a turn right now, so there is nothing to stop'); }) });
      expect(outputOf(await findTool(refusing.tools, 'stop_session').execute('c', { session_id: 't1' })))
        .toBe('Not stopped: it is not running a turn right now, so there is nothing to stop. Tell the user rather than retrying blindly.');
      // A session with no way to stop others is told so instead of the tool failing on a missing method.
      expect(outputOf(await findTool(createCustomTools(makeHost(makeBridge({ stopSession: undefined }))), 'stop_session').execute('c', { session_id: 't1' })))
        .toBe('Not stopped: this session cannot stop other sessions. Tell the user.');
    });

    it('passes model, effort and mode when it starts a session, and never a backend', async () => {
      const { bridge, tools } = full();
      expect(findTool(tools, 'start_session').parameters.properties).not.toHaveProperty('backend');
      await findTool(tools, 'start_session').execute('c', { prompt: 'Go', model: 'mock/mock-coder', effort: 'high', mode: 'autopilot', backend: 'openrouter', notify_me: true });
      expect(bridge.startSession).toHaveBeenCalledWith(expect.objectContaining({ model: 'mock/mock-coder', effort: 'high', mode: 'autopilot', notifyMe: true }));
      expect(bridge.startSession).not.toHaveBeenCalledWith(expect.objectContaining({ backend: expect.anything() }));
      expect(outputOf(await findTool(tools, 'configure_session').execute('c', { session_id: 's2', effort: 'low', skills: ['ui-check'] }))).toBe('Changed');
      expect(bridge.configureSession).toHaveBeenCalledWith({ sessionId: 's2', effort: 'low', approvals: undefined, skills: ['ui-check'] });
      expect(outputOf(await findTool(tools, 'configure_session').execute('c', { session_id: 's2' }))).toMatch(/give at least one/);
      expect(outputOf(await findTool(tools, 'configure_session').execute('c', { session_id: 's2', backend: 'copilot' }))).toMatch(/backend of a session cannot change/);
      const listed = outputOf(await findTool(tools, 'list_sessions').execute('c', {}));
      expect(listed).toContain('Models: mock/mock-coder');
      expect(listed).toContain('Efforts: low, high');
    });

    it('identifies Fusion tiers when the model is available', async () => {
      const { tools } = full({ sessionCatalog: () => ({ presets: [], skills: [], models: ['copilot/fusion'], efforts: ['medium', 'standard', 'high', 'max'] }) });
      expect(outputOf(await findTool(tools, 'list_sessions').execute('c', {}))).toContain('Copilot Fusion efforts: standard, high, max');
    });

    it('points agents at Copilot Fusion when the active catalog offers it, and says nothing about it otherwise', async () => {
      const fusion = createCustomTools(makeHost(makeBridge({
        sessionCatalog: () => ({ ...catalog, models: ['copilot/fusion'], efforts: ['standard', 'high', 'max'], modes: ['normal'], backends: ['copilot'] }),
      })));
      expect(findTool(fusion, 'task').description).toContain('copilot/fusion');
      expect(JSON.stringify(findTool(fusion, 'start_session'))).toContain('prefer copilot/fusion');
      expect(outputOf(await findTool(fusion, 'list_sessions').execute('c', {}))).toContain('prefer copilot/fusion');
      expect(outputOf(await findTool(fusion, 'list_sessions').execute('c', {}))).toContain('Models: copilot/fusion');

      const plain = createCustomTools(makeHost(makeBridge()));
      expect(findTool(plain, 'task').description).not.toContain('copilot/fusion');
      expect(JSON.stringify(findTool(plain, 'start_session'))).not.toContain('copilot/fusion');
    });

    it('lets the task tool pick a model and run in the background', async () => {
      const spawn = vi.fn(async () => ({ childId: 'kid', ok: true, text: '' }));
      const host = { ...makeHost(makeBridge()), spawnSubagent: spawn };
      const tools = createCustomTools(host);
      const out = outputOf(await findTool(tools, 'task').execute('c', { task: 'Look', model: 'mock/mock-alt', effort: 'low', background: true }));
      expect(spawn).toHaveBeenCalledWith(expect.objectContaining({ model: 'mock/mock-alt', effort: 'low', background: true }), undefined);
      expect(out).toMatch(/^Sub-agent kid started in the background/);
    });
  });

  it('gives every session the tools to coordinate other sessions', () => {
    const tools = createCustomTools(makeHost(makeBridge()));
    for (const name of ['start_session', 'message_session', 'stop_session', 'rename_session', 'archive_sessions', 'list_sessions']) {
      expect(tools.some((entry) => entry.name === name)).toBe(true);
    }
  });

  it('omits them when the session has no bridge to other sessions', () => {
    const tools = createCustomTools(makeHost());
    expect(tools.some((entry) => entry.name === 'start_session')).toBe(false);
  });

  it('passes the chosen preset and skills to the new session', async () => {
    const bridge = makeBridge();
    const tools = createCustomTools(makeHost(bridge));
    const result = await findTool(tools, 'start_session').execute('call_1', {
      prompt: 'Rewrite the parser.',
      title: 'Parser',
      preset: 'developer',
      skills: ['ui-check'],
      worktree: true,
    });
    expect(bridge.startSession).toHaveBeenCalledWith({
      prompt: 'Rewrite the parser.',
      title: 'Parser',
      preset: 'developer',
      skills: ['ui-check'],
      worktree: true,
      notifyMe: false,
      notes: [],
    });
    expect(outputOf(result)).toContain('Started session s1');
  });

  it('adds what became of the referenced attachments to the result of a start and a message', async () => {
    const fill = (notes?: string[]) => { notes?.push('Attachment #2 (two.png) went with the message.', 'Attachment #9 was not sent: the sending session has no such attachment.'); };
    const bridge = makeBridge({
      startSession: vi.fn(async (input: { notes?: string[] }) => { fill(input.notes); return 's1'; }),
      messageSession: vi.fn(async (input: { notes?: string[] }) => { fill(input.notes); return 'started' as const; }),
    });
    const tools = createCustomTools(makeHost(bridge));
    const started = outputOf(await findTool(tools, 'start_session').execute('c', { prompt: 'Look at ⟦att:2⟧' }));
    expect(started).toContain('Started session s1');
    expect(started).toContain('\n\nAttachment #2 (two.png) went with the message.\nAttachment #9 was not sent: the sending session has no such attachment.');
    const messaged = outputOf(await findTool(tools, 'message_session').execute('c', { session_id: 's7', text: 'Look at ⟦att:2⟧' }));
    expect(messaged).toMatch(/^Message sent\./);
    expect(messaged).toContain('Attachment #9 was not sent');
  });

  it('turns a refused start into a readable result instead of a crash', async () => {
    const bridge = makeBridge({
      startSession: vi.fn(async () => {
        throw new Error('unknown preset "tester"; available presets: developer');
      }),
    });
    const tools = createCustomTools(makeHost(bridge));
    const result = await findTool(tools, 'start_session').execute('call_1', { prompt: 'Do it.', preset: 'tester' });
    expect(outputOf(result)).toContain('unknown preset "tester"');
  });

  it('lists the other sessions together with the agents and skills to choose from', async () => {
    const tools = createCustomTools(makeHost(makeBridge()));
    const result = await findTool(tools, 'list_sessions').execute('call_1', {});
    const output = outputOf(result);
    expect(output).toContain('Other work');
    expect(output).toContain('developer (Developer)');
    expect(output).toContain('ui-check');
  });

  describe('limits and refusals (the legacy tool)', () => {
    function limited(overrides: Partial<SessionBridge> = {}, coordinator = true) {
      const limits = new CoordinationLimits();
      limits.begin('me');
      const bridge = makeBridge({
        coordinator,
        claim: (action, count) => limits.claim('me', action, { count, oneStartPerTurn: coordinator }),
        release: (action, count) => limits.release('me', action, count),
        ...overrides,
      });
      return { bridge, limits, tools: createCustomTools(makeHost(bridge)) };
    }

    it('starts one session per turn for a Workspace Master, and tells it to end its turn', async () => {
      const { bridge, tools } = limited();
      const first = outputOf(await findTool(tools, 'start_session').execute('c1', { prompt: 'A' }));
      expect(first).toMatch(/^Started session s1\. It works on its own\. End your turn now/);
      const second = outputOf(await findTool(tools, 'start_session').execute('c2', { prompt: 'B' }));
      expect(second).toBe(`Not started: ${SECOND_START}`);
      expect(bridge.startSession).toHaveBeenCalledTimes(1);
      expect(findTool(tools, 'start_session').description).toContain('One per turn');
    });

    it('puts no cap on messages, in one turn or across them', async () => {
      const { bridge, tools } = limited();
      for (let index = 0; index < 8; index += 1) {
        expect(outputOf(await findTool(tools, 'message_session').execute(`c${index}`, { session_id: 's2', text: 'x' }))).toMatch(/^Message sent\./);
      }
      expect(bridge.messageSession).toHaveBeenCalledTimes(8);
    });

    it('reports which sessions were not archived, and refuses more than a turn may archive', async () => {
      const { tools } = limited({
        archiveSessions: vi.fn(async ({ sessionIds }: { sessionIds: string[] }) => ({
          archived: sessionIds.filter((id) => id !== 'busy'),
          refused: sessionIds.includes('busy') ? [{ id: 'busy', reason: 'it is working right now' }] : [],
        })),
      });
      const result = outputOf(await findTool(tools, 'archive_sessions').execute('c1', { session_ids: ['a', 'busy', 'a'] }));
      expect(result).toBe('Archived 1 session; the user can restore them.\nNot archived:\n- busy: it is working right now\nTell the user what was not archived and why; do not retry blindly.');
      const many = Array.from({ length: 10 }, (_, index) => `s${index}`);
      expect(outputOf(await findTool(tools, 'archive_sessions').execute('c2', { session_ids: many }))).toBe(`Not archived: ${TOO_MANY_ARCHIVES}`);
    });

    it('renames this session when no id is given, names another by id or link, and cuts the name to one line', async () => {
      const { bridge, tools } = limited({
        renameSession: vi.fn(async ({ sessionId }: { sessionId?: string }) => {
          if (sessionId === 'gone') throw new Error('no session with this id belongs to this repo or folder');
        }),
      });
      expect(outputOf(await findTool(tools, 'rename_session').execute('c1', { session_id: 's2', title: `Apply:\n${'x'.repeat(80)}` })))
        .toMatch(/^Renamed to "Apply: x{52}…"\.$/);
      expect(bridge.renameSession).toHaveBeenCalledWith({ sessionId: 's2', title: `Apply: ${'x'.repeat(52)}…` });
      // No id at all names this session; the engine fills in the caller.
      expect(outputOf(await findTool(tools, 'rename_session').execute('c2', { title: 'Fix the scope rail' })))
        .toBe('Renamed this session to "Fix the scope rail".');
      expect(bridge.renameSession).toHaveBeenCalledWith({ title: 'Fix the scope rail' });
      expect(bridge.renameSession).toHaveBeenCalledTimes(2);
      expect(outputOf(await findTool(tools, 'rename_session').execute('c3', { session_id: 'howlness://session/s3', title: 'Parse the report' })))
        .toBe('Renamed to "Parse the report".');
      expect(bridge.renameSession).toHaveBeenLastCalledWith({ sessionId: 's3', title: 'Parse the report' });
      expect(outputOf(await findTool(tools, 'rename_session').execute('c4', { session_id: 'gone', title: 'x' })))
        .toBe('Could not rename that session: no session with this id belongs to this repo or folder.');
      expect(outputOf(await findTool(tools, 'rename_session').execute('c5', { title: '  ' })))
        .toBe('Not renamed: give a non-empty title, then call rename_session again.');
      expect(findTool(tools, 'rename_session').description).toContain('leave session_id out');
    });

    it('links 1 to 5 sessions', async () => {
      const linked: string[][] = [];
      const host = { ...makeHost(makeBridge()), linkSessions: (ids: string[]) => { linked.push(ids); } };
      const tools = createCustomTools(host);
      expect(outputOf(await findTool(tools, 'link_sessions').execute('c1', { session_ids: ['a', 'b', 'a'] }))).toBe('Linked 2 sessions.');
      expect(outputOf(await findTool(tools, 'link_sessions').execute('c2', { session_ids: ['1', '2', '3', '4', '5', '6'] })))
        .toBe('Not linked: give 1 to 5 session_ids (full session ids from your state). Call link_sessions again.');
      expect(linked).toEqual([['a', 'b']]);
    });

    it('lets the Workspace Master hand a change to its Change Master, and a Change Master hand work to the Workspace Master', async () => {
      const limits = new CoordinationLimits();
      limits.begin('me');
      const claim = (action: Parameters<NonNullable<SessionBridge['claim']>>[0], count?: number) => limits.claim('me', action, { count, oneStartPerTurn: true });
      const release = (action: Parameters<NonNullable<SessionBridge['release']>>[0], count?: number) => limits.release('me', action, count);
      const master = makeBridge({ coordinator: true, claim, release });
      const openspec = { change: null, stages: ['Apply'], status: async () => '', runStage: async () => '', changeMasterId: vi.fn(async (change: string) => `cm-${change}`) };
      const lead = createCustomTools({ ...makeHost(master), openspec });
      expect(lead.map((entry) => entry.name)).toContain('message_change_master');
      expect(lead.map((entry) => entry.name)).not.toContain('message_workspace_master');
      const sent = outputOf(await findTool(lead, 'message_change_master').execute('c1', { change: 'harden-auth', text: 'Fix N1' }));
      expect(sent).toMatch(/^Message sent to the Change Master of harden-auth\. When it finishes you get its last message/);
      expect(master.messageSession).toHaveBeenCalledWith({ sessionId: 'cm-harden-auth', text: 'Fix N1', notifyMe: true, notes: [] });
      expect(outputOf(await findTool(lead, 'message_change_master').execute('c2', { change: '', text: 'x' }))).toMatch(/^Not sent: say which change/);
      expect(outputOf(await findTool(lead, 'message_change_master').execute('c3', { change: 'a', text: ' ' }))).toMatch(/^Not sent: write the whole request/);

      const workspaceMasterBridge = makeBridge({ workspaceMasterId: vi.fn(async () => 'orch1') });
      const change = createCustomTools(makeHost(workspaceMasterBridge));
      expect(change.map((entry) => entry.name)).toContain('message_workspace_master');
      expect(change.map((entry) => entry.name)).not.toContain('message_change_master');
      expect(outputOf(await findTool(change, 'message_workspace_master').execute('c4', { text: 'Start a new change' }))).toMatch(/^Message sent to the Workspace Master\./);
      expect(workspaceMasterBridge.messageSession).toHaveBeenCalledWith({ sessionId: 'orch1', text: 'Start a new change', notifyMe: true, notes: [] });
    });

    it('returns a refused hand-off as text', async () => {
      const limits = new CoordinationLimits();
      limits.begin('me');
      const bridge = makeBridge({
        coordinator: true,
        claim: (action, count) => limits.claim('me', action, { count }),
        release: (action, count) => limits.release('me', action, count),
        workspaceMasterId: async () => 'orch1',
        messageSession: vi.fn(async () => { throw new Error('that session is working right now. Wait for its result'); }),
      });
      const tools = createCustomTools(makeHost(bridge));
      for (let index = 0; index < 5; index += 1) {
        expect(outputOf(await findTool(tools, 'message_workspace_master').execute(`c${index}`, { text: 'x' }))).toBe('Not sent: that session is working right now. Wait for its result.');
      }
    });
  });

});
