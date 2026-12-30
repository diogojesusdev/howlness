import { describe, expect, it } from 'vitest';
import type { SessionSummary } from '@howlness/protocol';
import { leadOfMessage, senderPrefix } from './messageFrom';

const session = (input: Partial<SessionSummary>): Pick<SessionSummary, 'kind' | 'openspec'> => ({
  kind: 'work', openspec: null, ...input,
} as SessionSummary);

const workspaceMaster = session({ kind: 'workspace-master', openspec: null });
const changeMaster = session({ kind: 'workspace-master', openspec: { change: 'sprint-127452', stage: null } });
const stageLead = session({ kind: 'workspace-master', openspec: { change: 'sprint-127452', stage: 'Apply' } });
const ordinary = session({ kind: 'work' });

describe('the lead a message came from', () => {
  it('names the Workspace Master and the Change Master as themselves', () => {
    expect(leadOfMessage('workspace-master', workspaceMaster)).toBe('workspace-master');
    expect(leadOfMessage('session', changeMaster)).toBe('change master');
    expect(senderPrefix('workspace-master', workspaceMaster)).toBe('from Workspace Master');
    expect(senderPrefix('session', changeMaster)).toBe('from Change Master');
  });

  it('reads a Change Master as one even when an older transcript tagged it workspace-master', () => {
    expect(leadOfMessage('workspace-master', changeMaster)).toBe('change master');
    expect(senderPrefix('workspace-master', changeMaster)).toBe('from Change Master');
  });

  it('keeps an OpenSpec stage lead and an ordinary sender as a session', () => {
    expect(leadOfMessage('workspace-master', stageLead)).toBeNull();
    expect(leadOfMessage('session', stageLead)).toBeNull();
    expect(leadOfMessage('session', ordinary)).toBeNull();
    expect(senderPrefix('session', ordinary)).toBe('from session');
  });

  it('falls back to the stored tag only when the sender session is not known', () => {
    expect(leadOfMessage('workspace-master', null)).toBe('workspace-master');
    expect(leadOfMessage('session', null)).toBeNull();
    expect(senderPrefix('app', null)).toBe('howlness · about');
  });
});
