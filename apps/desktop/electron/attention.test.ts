import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OVERLAY_COLORS, OVERLAY_SIZE, dockBadgeText, planBadge, renderOverlay, unreadText, waitingText } from './attention';

const none = { running: 0, waiting: 0, unread: 0 };

describe('what each platform shows', () => {
  it('shows a question mark for waiting and a count for unread on Windows, waiting first', () => {
    expect(planBadge('win32', none).overlay).toBeNull();
    expect(planBadge('win32', { ...none, unread: 4 }).overlay).toEqual({ kind: 'unread', text: '4' });
    expect(planBadge('win32', { ...none, waiting: 1, unread: 4 }).overlay).toEqual({ kind: 'waiting', text: '?' });
    expect(planBadge('win32', { ...none, waiting: 3 }).overlay).toEqual({ kind: 'waiting', text: '?3' });
  });

  it('describes all three numbers even when the overlay shows one', () => {
    expect(planBadge('win32', { running: 2, waiting: 1, unread: 3 }).description).toBe('1 waiting for you, 3 finished, not read, 2 running');
    expect(planBadge('win32', none).description).toBe('');
  });

  it('marks work in progress on Windows and macOS only', () => {
    expect(planBadge('win32', { ...none, running: 1 }).working).toBe(true);
    expect(planBadge('darwin', { ...none, running: 1 }).working).toBe(true);
    expect(planBadge('win32', none).working).toBe(false);
    expect(planBadge('linux', { ...none, running: 1 }).working).toBe(false);
  });

  it('writes both counts in the Dock badge and a total in the Linux launcher', () => {
    expect(planBadge('darwin', { running: 1, waiting: 2, unread: 3 }).dockText).toBe('?2 · 3');
    expect(planBadge('darwin', { ...none, unread: 3 }).dockText).toBe('3');
    expect(planBadge('darwin', none).dockText).toBe('');
    expect(dockBadgeText({ ...none, waiting: 1 })).toBe('?');
    expect(planBadge('linux', { running: 1, waiting: 2, unread: 3 }).launcherCount).toBe(5);
    expect(planBadge('freebsd', { running: 1, waiting: 2, unread: 3 })).toEqual(planBadge('freebsd', none));
  });

  it('caps long counts', () => {
    expect(waitingText(9)).toBe('?9');
    expect(waitingText(10)).toBe('?9+');
    expect(unreadText(99)).toBe('99');
    expect(unreadText(100)).toBe('99+');
  });
});

describe('the Windows overlay picture', () => {
  const pixel = (bitmap: Buffer, x: number, y: number): number[] => {
    const at = (y * OVERLAY_SIZE + x) * 4;
    return [bitmap[at + 2]!, bitmap[at + 1]!, bitmap[at]!, bitmap[at + 3]!];
  };

  it('is a round badge: clear corners, solid colour inside', () => {
    const { width, height, bitmap } = renderOverlay('waiting', '?');
    expect([width, height, bitmap.length]).toEqual([OVERLAY_SIZE, OVERLAY_SIZE, OVERLAY_SIZE * OVERLAY_SIZE * 4]);
    expect(pixel(bitmap, 0, 0)[3]).toBe(0);
    expect(pixel(bitmap, 5, 16)).toEqual([0xc9, 0x96, 0x2e, 255]);
    expect(pixel(renderOverlay('unread', '3').bitmap, 5, 16)).toEqual([0xb5, 0x53, 0x3c, 255]);
  });

  it('draws ink in the middle for every text it is given', () => {
    for (const text of ['?', '?2', '?9+', '7', '42', '99+']) {
      const { bitmap } = renderOverlay('unread', text);
      const ink = [...Array(OVERLAY_SIZE * OVERLAY_SIZE).keys()].filter((index) => bitmap[index * 4 + 2] === 0xff && bitmap[index * 4 + 1] === 0xf6).length;
      expect(ink, text).toBeGreaterThan(20);
    }
  });
});

describe('colours', () => {
  it('match the theme tokens they are copied from', () => {
    const tokens = fs.readFileSync(new URL('../src/lib/theme/tokens.css', import.meta.url), 'utf8');
    for (const [token, value] of [
      ['bg', OVERLAY_COLORS.ring],
      ['warn', OVERLAY_COLORS.waiting],
      ['error', OVERLAY_COLORS.unread],
      ['text-unread', OVERLAY_COLORS.unreadText],
    ]) {
      expect(tokens).toContain(`--${token}: ${value};`);
    }
    expect(OVERLAY_COLORS.waitingText).toBe(OVERLAY_COLORS.ring);
  });
});
