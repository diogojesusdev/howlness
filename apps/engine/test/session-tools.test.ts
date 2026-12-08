import { describe, expect, it, vi } from 'vitest';
import { createCustomTools, type SessionBridge, type ToolHost } from '../src/pi/tools.js';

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
});
