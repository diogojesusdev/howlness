import { describe, expect, it } from 'vitest';
import { canMoveToShared, dataUrlBytes } from './sessionTransferRules';
import type { SessionSummary } from '@howlness/protocol';

const base = {
  id: 's1', scopeId: 'scope', kind: 'work', state: 'idle', title: 'One', updatedAt: '2026-12-17T10:00:00.000Z',
  createdAt: '2026-12-17T10:00:00.000Z', cwd: '/work',
} as SessionSummary;

describe('moving a session to the shared server', () => {
  it('offers it only for an idle ordinary local session while the shared server is ready', () => {
    expect(canMoveToShared(base, true)).toBe(true);
    expect(canMoveToShared(base, false)).toBe(false);
    expect(canMoveToShared({ ...base, sharedId: 'remote' }, true)).toBe(false);
    expect(canMoveToShared({ ...base, archivedAt: '2026-12-17T11:00:00.000Z' }, true)).toBe(false);
    expect(canMoveToShared({ ...base, parentId: 'parent' }, true)).toBe(false);
    expect(canMoveToShared({ ...base, kind: 'review' }, true)).toBe(false);
  });
});

describe('reading an attachment from its data URL', () => {
  it('decodes base64 bytes', () => {
    expect(Array.from(dataUrlBytes('data:image/png;base64,aGVsbG8='))).toEqual([104, 101, 108, 108, 111]);
  });

  it('decodes percent-encoded text when the URL is not base64', () => {
    expect(Array.from(dataUrlBytes('data:text/plain;charset=utf-8,hi%20there'))).toEqual(Array.from(new TextEncoder().encode('hi there')));
  });

  it('refuses a value that is not a data URL', () => {
    expect(() => dataUrlBytes('https://example.test/file')).toThrow(/could not be read/);
  });
});
