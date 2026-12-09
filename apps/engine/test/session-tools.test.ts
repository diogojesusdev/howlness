import { describe, expect, it, vi } from 'vitest';
import { createCustomTools, type SessionBridge, type ToolHost } from '../src/pi/tools.js';
import { COORDINATION_LIMIT, CoordinationLimits, SECOND_START, TOO_MANY_ARCHIVES } from '../src/coordination.js';

type Tools = ReturnType<typeof createCustomTools>;

const catalog = {
  presets: [{ id: 'developer', name: 'Developer', description: 'implements a change' }],
  skills: [{ name: 'ui-check', description: 'checks a UI in the browser' }],
};

function makeBridge(overrides: Partial<SessionBridge> = {}): SessionBridge {
  return {
    startSession: vi.fn(async () => 's1'),
    messageSession: vi.fn(async () => undefined),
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
  it('gives every session the tools to coordinate other sessions', () => {
    const tools = createCustomTools(makeHost(makeBridge()));
    for (const name of ['start_session', 'message_session', 'rename_session', 'archive_sessions', 'list_sessions']) {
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
    });
    expect(outputOf(result)).toContain('Started session s1');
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

  describe('limits and refusals (MAI)', () => {
    function limited(overrides: Partial<SessionBridge> = {}, coordinator = true) {
      const limits = new CoordinationLimits();
      limits.begin('me', true);
      const bridge = makeBridge({
        coordinator,
        claim: (action, count) => limits.claim('me', action, { count, oneStartPerTurn: coordinator }),
        release: (action, count) => limits.release('me', action, count),
        ...overrides,
      });
      return { bridge, limits, tools: createCustomTools(makeHost(bridge)) };
    }

    it('starts one session per turn for an orchestrator, and tells it to end its turn', async () => {
      const { bridge, tools } = limited();
      const first = outputOf(await findTool(tools, 'start_session').execute('c1', { prompt: 'A' }));
      expect(first).toMatch(/^Started session s1\. It works on its own\. End your turn now/);
      const second = outputOf(await findTool(tools, 'start_session').execute('c2', { prompt: 'B' }));
      expect(second).toBe(`Not started: ${SECOND_START}`);
      expect(bridge.startSession).toHaveBeenCalledTimes(1);
      expect(findTool(tools, 'start_session').description).toContain('One per turn');
    });

    it('caps sessions started or messaged per user message, and a refused action does not count', async () => {
      const { limits, tools } = limited({
        messageSession: vi.fn(async ({ sessionId }: { sessionId: string }) => {
          if (sessionId === 'busy') throw new Error('that session is working right now. Wait for its result before you send it a message, or tell the user');
        }),
      });
      expect(outputOf(await findTool(tools, 'message_session').execute('c1', { session_id: 'busy', text: 'x' })))
        .toBe('Could not message that session: that session is working right now. Wait for its result before you send it a message, or tell the user. Do not retry it blindly: tell the user, or fix what this says.');
      expect(outputOf(await findTool(tools, 'start_session').execute('c2', { prompt: 'A' }))).toMatch(/^Started/);
      limits.begin('me', false);
      expect(outputOf(await findTool(tools, 'message_session').execute('c3', { session_id: 's2', text: 'x' }))).toMatch(/^Message sent\. When that session finishes/);
      expect(outputOf(await findTool(tools, 'message_session').execute('c4', { session_id: 's2', text: 'y' }))).toBe('Message sent. When that session finishes you get its last message as a new message. Send any other message this turn needs, then end your turn without calling other tools.');
      expect(outputOf(await findTool(tools, 'message_session').execute('c5', { session_id: 's2', text: 'z' }))).toBe(`Not sent: ${COORDINATION_LIMIT}`);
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

    it('cuts a new name to one short line and returns a refused rename as text', async () => {
      const { bridge, tools } = limited({
        renameSession: vi.fn(async ({ sessionId }: { sessionId: string }) => {
          if (sessionId === 'me') throw new Error('that is this session');
        }),
      });
      expect(outputOf(await findTool(tools, 'rename_session').execute('c1', { session_id: 's2', title: `Apply:\n${'x'.repeat(80)}` })))
        .toMatch(/^Renamed to "Apply: x{52}…"\.$/);
      expect(bridge.renameSession).toHaveBeenCalledWith({ sessionId: 's2', title: `Apply: ${'x'.repeat(52)}…` });
      expect(outputOf(await findTool(tools, 'rename_session').execute('c2', { session_id: 'me', title: 'Me' }))).toBe('Could not rename that session: that is this session.');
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

    it('counts a started OpenSpec stage towards the request cap, but not a refused one', async () => {
      const limits = new CoordinationLimits();
      limits.begin('me', true);
      const bridge = makeBridge({
        claim: (action, count) => limits.claim('me', action, { count, oneStartPerTurn: true }),
        release: (action, count) => limits.release('me', action, count),
      });
      let answer = 'Not started: Apply cannot start yet.';
      const openspec = {
        change: 'c', stages: ['Apply'],
        status: async () => '',
        runStage: vi.fn(async () => answer),
      };
      const tools = createCustomTools({ ...makeHost(bridge), openspec });
      const run = () => findTool(tools, 'openspec_run_stage').execute('c', { stage: 'Apply', name: 'Apply it' }).then(outputOf);
      for (let index = 0; index < 4; index += 1) expect(await run()).toBe('Not started: Apply cannot start yet.');
      answer = 'Started Apply for c as session x ("Apply it").';
      expect(await run()).toMatch(/^Started/);
      limits.begin('me', false);
      expect(await run()).toMatch(/^Started/);
      limits.begin('me', false);
      expect(await run()).toMatch(/^Started/);
      limits.begin('me', false);
      expect(await run()).toBe(`Not started: ${COORDINATION_LIMIT}`);
      expect(openspec.runStage).toHaveBeenCalledTimes(7);
    });
  });
});
