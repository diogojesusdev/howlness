import { describe, expect, it, vi } from 'vitest';
import type { EngineEvent, RepoArtifact, SessionSummary, TimelineItem } from '@howlness/protocol';
import {
  buildCanvasContext,
  extractChatMessages,
  handleCanvasMessage,
  isAllowedCanvasApiPath,
  isCanvasRequest,
  isScopeEvent,
  type CanvasStoreDeps,
} from './canvasBridge';

describe('isCanvasRequest', () => {
  it('accepts valid canvas request messages and rejects unrelated window messages', () => {
    expect(isCanvasRequest({ __howlness: 'canvas', id: 1, action: 'getSession', params: {} })).toBe(true);
    expect(isCanvasRequest({ __howlness: 'host', id: 1, action: 'getSession' })).toBe(false);
    expect(isCanvasRequest({ __howlness: 'canvas', id: '1', action: 'getSession' })).toBe(false);
    expect(isCanvasRequest(null)).toBe(false);
  });
});

describe('extractChatMessages', () => {
  it('returns only user and assistant messages in chronological order', () => {
    const timeline: TimelineItem[] = [
      { kind: 'user', id: 'u1', at: '2026-01-01T00:00:00Z', text: 'Hello' },
      { kind: 'thinking', id: 't1', at: '2026-01-01T00:00:01Z', text: 'Hmm' },
      { kind: 'assistant', id: 'a1', at: '2026-01-01T00:00:02Z', text: 'Hi there' },
    ];
    expect(extractChatMessages(timeline)).toEqual([
      { id: 'u1', role: 'user', text: 'Hello', at: '2026-01-01T00:00:00Z' },
      { id: 'a1', role: 'assistant', text: 'Hi there', at: '2026-01-01T00:00:02Z' },
    ]);
  });
});

describe('isScopeEvent', () => {
  const sessionIds = new Set(['s1', 's2']);

  it('matches events for the workspace or its sessions and drops other workspaces', () => {
    expect(isScopeEvent({ type: 'text.delta', sessionId: 's1', runId: 'r1', seq: 1, at: 'now', text: 'a' }, 'scope-a', sessionIds)).toBe(true);
    expect(isScopeEvent({ type: 'text.delta', sessionId: 'other', runId: 'r1', seq: 1, at: 'now', text: 'a' }, 'scope-a', sessionIds)).toBe(false);
    expect(isScopeEvent({ type: 'openspec.changed', sessionId: '', seq: 1, at: 'now', scopeId: 'scope-a', openspec: null }, 'scope-a', sessionIds)).toBe(true);
    expect(isScopeEvent({ type: 'openspec.changed', sessionId: '', seq: 1, at: 'now', scopeId: 'scope-b', openspec: null }, 'scope-a', sessionIds)).toBe(false);
  });
});

describe('isAllowedCanvasApiPath', () => {
  const sessionIds = new Set(['sess-1', 'sess-2']);

  it('allows paths under the current workspace and its sessions only', () => {
    expect(isAllowedCanvasApiPath('/api/scopes/scope-1/git', 'scope-1', sessionIds)).toBe(true);
    expect(isAllowedCanvasApiPath('/api/scopes/scope-1/openspec?foo=1', 'scope-1', sessionIds)).toBe(true);
    expect(isAllowedCanvasApiPath('/api/sessions/sess-1/chat', 'scope-1', sessionIds)).toBe(true);
    expect(isAllowedCanvasApiPath('/api/sessions/sess-2/message', 'scope-1', sessionIds)).toBe(true);
  });

  it('rejects paths for other workspaces, other sessions, traversal, or global settings', () => {
    expect(isAllowedCanvasApiPath('/api/scopes/scope-2/git', 'scope-1', sessionIds)).toBe(false);
    expect(isAllowedCanvasApiPath('/api/sessions/other-sess/chat', 'scope-1', sessionIds)).toBe(false);
    expect(isAllowedCanvasApiPath('/api/settings', 'scope-1', sessionIds)).toBe(false);
    expect(isAllowedCanvasApiPath('/api/scopes/scope-1/../settings', 'scope-1', sessionIds)).toBe(false);
  });
});

describe('handleCanvasMessage and buildCanvasContext', () => {
  const artifact: RepoArtifact = {
    id: 'art-1',
    scopeId: 'scope-1',
    title: 'Control Panel',
    summary: null,
    kind: 'html',
    filename: 'panel.html',
    mime: 'text/html',
    size: 120,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    sessionId: 'sess-1',
    sessionTitle: 'Main session',
    lastEditor: { by: 'ai', sessionId: 'sess-1', sessionTitle: 'Main session', at: '2026-01-01T00:00:00Z' },
    etag: 'e1',
  };

  function makeHost(): CanvasStoreDeps {
    const sess: SessionSummary = {
      id: 'sess-1',
      scopeId: 'scope-1',
      title: 'Main session',
      kind: 'work',
      state: 'idle',
      cwd: '/repo',
      model: 'mock',
      thinking: 'off',
      costUsd: 0,
      tokens: 0,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    return {
      app: { scopes: [{ id: 'scope-1', label: 'Repo', path: '/repo', kind: 'repo', addedAt: '2026-01-01T00:00:00Z' }], sessions: [sess] },
      scopeId: 'scope-1',
      sessionId: 'sess-1',
      activeSession: sess,
      artifactsScope: 'scope-1',
      repoArtifacts: [artifact],
      picks: { presetId: 'default', model: null, thinking: 'medium', mode: 'normal' },
      scopeView: 'sessions',
      pendingFile: null,
      loadArtifacts: vi.fn(async () => {}),
      readArtifact: vi.fn(async () => ({ artifact, content: '<p>hi</p>', truncated: false, binary: false, etag: 'e1' })),
      saveArtifact: vi.fn(async (_scope, _id, content) => ({ artifact, content, truncated: false, binary: false, etag: 'e2' })),
      openArtifact: vi.fn(async () => {}),
      createSession: vi.fn(async () => {}),
      sendMessage: vi.fn(async () => {}),
      expandQuotes: vi.fn(async (q) => q),
      refreshChat: vi.fn(async () => {}),
      openSession: vi.fn(async () => {}),
      upsertSession: vi.fn(),
      prefillComposer: vi.fn(),
      addQuote: vi.fn(() => true),
      toast: vi.fn(),
      chooseChange: vi.fn(),
    };
  }

  it('builds context and routes sendPrompt, sendState, fillComposer, and navigate actions', async () => {
    const host = makeHost();
    expect(buildCanvasContext(host, 'scope-1', artifact)).toMatchObject({
      scopeId: 'scope-1',
      scopeLabel: 'Repo',
      artifactId: 'art-1',
      sessionId: 'sess-1',
    });

    const sent = await handleCanvasMessage(host, 'scope-1', artifact, {
      __howlness: 'canvas',
      id: 1,
      action: 'sendPrompt',
      params: { text: 'Run checks', mode: 'queue' },
    });
    expect(sent).toEqual({
      __howlness: 'host',
      type: 'response',
      id: 1,
      ok: true,
      result: { ok: true, sessionId: 'sess-1', mode: 'queue' },
    });
    expect(host.sendMessage).toHaveBeenCalledWith('Run checks', [], []);

    const stateSent = await handleCanvasMessage(host, 'scope-1', artifact, {
      __howlness: 'canvas',
      id: 2,
      action: 'sendState',
      params: { data: { filter: 'open' }, prompt: 'Apply filter:' },
    });
    expect(stateSent.ok).toBe(true);
    expect(host.sendMessage).toHaveBeenLastCalledWith('Apply filter:\n```json\n{\n  "filter": "open"\n}\n```', [], []);

    await handleCanvasMessage(host, 'scope-1', artifact, {
      __howlness: 'canvas',
      id: 3,
      action: 'fillComposer',
      params: { text: 'Draft text' },
    });
    expect(host.prefillComposer).toHaveBeenCalledWith('sess-1', 'Draft text');
  });
});
