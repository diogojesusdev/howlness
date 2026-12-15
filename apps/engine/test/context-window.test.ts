import { describe, expect, it } from 'vitest';
import { usableContextLimit, withContextLimit } from '../src/pi/context-window.js';
import { CopilotSession } from '../src/copilot/session.js';
import type { AcpClient } from '../src/copilot/acp.js';
import type { CopilotConfigOption, CopilotEvent } from '../src/copilot/types.js';

describe('PI context window', () => {
  const model = { provider: 'mock', id: 'coder', contextWindow: 128_000, maxTokens: 64_000 };

  it('caps the session model and output budget without modifying the catalog', () => {
    expect(withContextLimit(model, 32_000)).toEqual({ ...model, contextWindow: 32_000, maxTokens: 32_000 });
    expect(model.contextWindow).toBe(128_000);
    expect(withContextLimit(model, null)).toBe(model);
  });

  it('refuses invalid and over-maximum windows', () => {
    for (const limit of [0, -1, 1.5, NaN, 129_000]) {
      expect(() => withContextLimit(model, limit)).toThrow();
    }
    expect(() => withContextLimit({}, 32_000)).toThrow(/does not advertise/);
  });

  it('keeps a remembered cap only while the model can take it', () => {
    expect(usableContextLimit(model, 32_000)).toBe(32_000);
    expect(usableContextLimit(model, 128_000)).toBe(128_000);
    expect(usableContextLimit(model, 200_000)).toBeNull();
    expect(usableContextLimit(model, null)).toBeNull();
    expect(usableContextLimit(model, 0)).toBeNull();
    expect(usableContextLimit({}, 32_000)).toBeNull();
  });
});

describe('Copilot model request', () => {
  it('sets the requested model even when the CLI already reports it as current', async () => {
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const config = [{ id: 'model', type: 'select', currentValue: 'claude-sonnet-5.5', options: [{ value: 'claude-sonnet-5.5', name: 'Sonnet' }] }];
    const client = {
      request: async (method: string, params: Record<string, unknown>) => {
        calls.push({ method, params });
        return { sessionId: 'test', configOptions: config };
      },
    } as unknown as AcpClient;
    await CopilotSession.open({
      client, cwd: 'test', sessionId: null, mcpServers: [], model: 'claude-sonnet-5.5',
      onEvent: () => {}, onPermission: async () => 'deny', onQuestion: async () => ({ action: 'decline' }),
    });
    expect(calls).toContainEqual({
      method: 'session/set_config_option',
      params: { sessionId: 'test', configId: 'model', value: 'claude-sonnet-5.5' },
    });
  });
});

describe('Copilot context tier', () => {
  async function open(options: { resume?: boolean; reject?: boolean; unsupported?: boolean; contextTier?: 'long_context'; events?: CopilotEvent[] } = {}) {
    let tier = 'default';
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const config = (): CopilotConfigOption[] => options.unsupported ? [] : [{
      id: 'contextTier', type: 'select', currentValue: tier,
      options: [{ value: 'default', name: 'Default' }, { value: 'long_context', name: 'Long · 1M' }],
    }];
    const client = {
      request: async (method: string, params: Record<string, unknown>) => {
        calls.push({ method, params });
        if (method === 'session/set_config_option') {
          if (options.reject) throw new Error('Compact the session first.');
          tier = String(params.value);
        }
        return { sessionId: 'test', configOptions: config() };
      },
    } as unknown as AcpClient;
    const session = await CopilotSession.open({
      client, cwd: 'test', sessionId: options.resume ? 'test' : null, mcpServers: [],
      contextTier: options.contextTier,
      onEvent: (event: CopilotEvent) => { options.events?.push(event); }, onPermission: async () => 'deny', onQuestion: async () => ({ action: 'decline' }),
    });
    return { session, calls };
  }

  it('uses the advertised ACP control on new and loaded sessions', async () => {
    for (const resume of [false, true]) {
      const { session, calls } = await open({ resume, contextTier: 'long_context' });
      expect(calls.at(-1)).toEqual({
        method: 'session/set_config_option',
        params: { sessionId: 'test', configId: 'contextTier', value: 'long_context' },
      });
      expect(session.contextSelection().contextTier).toBe('long_context');
      expect(session.contextSelection().contextOptions[1].name).toBe('Long · 1M');
      session.ingest({ update: { sessionUpdate: 'config_option_update', configOptions: [{
        id: 'contextTier', currentValue: 'default', options: [{ value: 'default', name: 'Default' }],
      }] } });
      expect(session.contextSelection().contextTier).toBe('default');
      expect(session.contextSelection().contextOptions).toHaveLength(1);
    }
  });

  it('keeps the previous tier on rejection and refuses unsupported controls', async () => {
    const { session } = await open({ reject: true });
    await expect(session.setContextTier('long_context')).rejects.toThrow(/Compact/);
    expect(session.contextSelection().contextTier).toBe('default');
    const unsupported = await open({ unsupported: true });
    await expect(unsupported.session.setContextTier('long_context')).rejects.toThrow(/does not support/);
    expect(unsupported.calls).toHaveLength(1);
  });

  it('starts on the default tier, with a warning, when the CLI refuses the remembered one', async () => {
    const events: CopilotEvent[] = [];
    const { session } = await open({ contextTier: 'long_context', unsupported: true, events });
    expect(session.contextSelection().contextTier).toBeNull();
    expect(events).toContainEqual({ type: 'notice', level: 'warn', text: expect.stringContaining('kept its default context size') });
  });

  it('says nothing when the default size is asked of a model that offers no choice', async () => {
    const events: CopilotEvent[] = [];
    await open({ contextTier: 'default', unsupported: true, events });
    expect(events.filter((event) => event.type === 'notice')).toEqual([]);
  });
});
