import { afterEach, describe, expect, it, vi } from 'vitest';
import { notificationRef, notify, openNotification } from './notify';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubBridge(notify: (title: string, body: string, ref?: unknown) => Promise<void>): void {
  vi.stubGlobal('window', { howlness: { notify } });
}

describe('notify', () => {
  it('sends the session a question notification is about', async () => {
    const sent: unknown[][] = [];
    stubBridge(async (title, body, ref) => {
      sent.push([title, body, ref]);
    });
    await notify('howlness — build · Needs you', 'Which branch?', { scopeId: 'f-1', sessionId: 's-1' });
    expect(sent).toEqual([['howlness — build · Needs you', 'Which branch?', { scopeId: 'f-1', sessionId: 's-1' }]]);
  });

  it('sends nothing to open for a notification that only reports', async () => {
    const sent: unknown[][] = [];
    stubBridge(async (title, body, ref) => {
      sent.push([title, body, ref]);
    });
    await notify('howlness — build · Finished', 'build');
    expect(sent).toEqual([['howlness — build · Finished', 'build', null]]);
  });

  it('stays quiet in a browser and when the shell refuses', async () => {
    await expect(notify('t', 'b')).resolves.toBeUndefined();
    stubBridge(async () => {
      throw new Error('notifications are off');
    });
    await expect(notify('t', 'b', { scopeId: 'f-1', sessionId: 's-1' })).resolves.toBeUndefined();
  });
});

describe('the session a notification opens', () => {
  it('is the one that raised it', () => {
    expect(notificationRef({ id: 's-1', scopeId: 'f-1' })).toEqual({ scopeId: 'f-1', sessionId: 's-1' });
  });

  it('is nothing when that session is not loaded', () => {
    expect(notificationRef(null)).toBeNull();
    expect(notificationRef(undefined)).toBeNull();
  });
});

describe('a clicked notification', () => {
  const target = () => {
    const opened: string[][] = [];
    return {
      opened,
      session: (id: string) => (id === 's-1' ? { id } : null),
      openSession: async (scopeId: string, sessionId: string) => {
        opened.push([scopeId, sessionId]);
      },
    };
  };

  it('opens the session it names', () => {
    const store = target();
    openNotification(store, { scopeId: 'f-1', sessionId: 's-1' });
    expect(store.opened).toEqual([['f-1', 's-1']]);
  });

  it('is ignored when that session is gone, without an error to the user', () => {
    const store = target();
    openNotification(store, { scopeId: 'f-1', sessionId: 's-9' });
    expect(store.opened).toEqual([]);
  });
});
