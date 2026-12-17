import { describe, expect, it } from 'vitest';
import { CopilotSession } from '../src/copilot/session.js';
import type { AcpClient } from '../src/copilot/acp.js';
import type { CopilotEvent } from '../src/copilot/types.js';

describe('Copilot message boundaries', () => {
  it('distinguishes commentary before a tool from the final answer and does not repeat either', async () => {
    const events: CopilotEvent[] = [];
    let session: CopilotSession;
    const client = {
      request: async (method: string) => {
        if (method !== 'session/prompt') return { sessionId: 'test' };
        session.ingest({ update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Checking the files.' } } });
        session.ingest({ update: { sessionUpdate: 'tool_call', toolCallId: 'read', kind: 'read' } });
        session.ingest({ update: { sessionUpdate: 'tool_call_update', toolCallId: 'read', status: 'completed' } });
        session.ingest({ update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Final answer.' } } });
        return { stopReason: 'end_turn' };
      },
    } as unknown as AcpClient;
    session = await CopilotSession.open({
      client, cwd: 'test', sessionId: null, mcpServers: [],
      onEvent: (event) => events.push(event), onPermission: async () => 'deny', onQuestion: async () => ({ action: 'decline' }),
    });
    await session.prompt('Check the files.');
    const ends = events.filter((event) => event.type === 'assistant.end');
    expect(ends).toEqual([
      { type: 'assistant.end', text: 'Checking the files.', final: false, durationMs: expect.any(Number) },
      { type: 'assistant.end', text: 'Final answer.', final: true, durationMs: expect.any(Number) },
    ]);
    for (const end of ends) if (end.type === 'assistant.end') expect(end.durationMs).toBeGreaterThanOrEqual(0);
  });
});

describe('Copilot failed tool calls', () => {
  async function ended(update: Record<string, unknown>) {
    const events: CopilotEvent[] = [];
    let session: CopilotSession;
    const client = {
      request: async (method: string) => {
        if (method !== 'session/prompt') return { sessionId: 'test' };
        session.ingest({ update: { sessionUpdate: 'tool_call', toolCallId: 'c1', kind: 'search' } });
        session.ingest({ update: { sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'failed', ...update } });
        return { stopReason: 'end_turn' };
      },
    } as unknown as AcpClient;
    session = await CopilotSession.open({
      client, cwd: 'test', sessionId: null, mcpServers: [],
      onEvent: (event) => events.push(event), onPermission: async () => 'deny', onQuestion: async () => ({ action: 'decline' }),
    });
    await session.prompt('Search.');
    const end = events.find((event) => event.type === 'tool.end');
    return end?.type === 'tool.end' ? end : null;
  }

  it('keeps the reason a failed call reports outside its output', async () => {
    expect((await ended({ error: { message: 'Search paths do not exist: a,b', code: 'failure' } }))?.resultText).toBe('Search paths do not exist: a,b');
    expect((await ended({ rawOutput: { error: 'EACCES: permission denied' } }))?.resultText).toBe('EACCES: permission denied');
  });

  it('keeps the text of a refusal and of a plain error result', async () => {
    expect((await ended({ rawOutput: { content: 'refused' } }))?.resultText).toBe('refused');
    expect((await ended({ content: [{ type: 'content', content: { type: 'text', text: 'Error: nope' } }] }))?.resultText).toBe('Error: nope');
  });

  it('says so when a failed call returned nothing', async () => {
    const end = await ended({});
    expect(end?.ok).toBe(false);
    expect(end?.resultText).toBe('The tool failed without returning a message');
  });
});
