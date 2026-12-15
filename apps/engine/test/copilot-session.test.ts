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
    expect(events.filter((event) => event.type === 'assistant.end')).toEqual([
      { type: 'assistant.end', text: 'Checking the files.', final: false },
      { type: 'assistant.end', text: 'Final answer.', final: true },
    ]);
  });
});
