import { describe, expect, it } from 'vitest';
import { SPLASH_MAX_WAIT_MS, shouldRevealWindow, splashHtml } from './splash';

describe('when the splash gives way to the main window', () => {
  it('waits for the page', () => {
    expect(shouldRevealWindow({ windowReady: false, engineSettled: true, waitedMs: 0 })).toBe(false);
    expect(shouldRevealWindow({ windowReady: false, engineSettled: true, waitedMs: SPLASH_MAX_WAIT_MS * 2 })).toBe(false);
  });

  it('waits for the engine to answer, ready or failed', () => {
    expect(shouldRevealWindow({ windowReady: true, engineSettled: false, waitedMs: 500 })).toBe(false);
    expect(shouldRevealWindow({ windowReady: true, engineSettled: true, waitedMs: 0 })).toBe(true);
  });

  it('stops waiting for a slow engine after a bounded time', () => {
    expect(shouldRevealWindow({ windowReady: true, engineSettled: false, waitedMs: SPLASH_MAX_WAIT_MS - 1 })).toBe(false);
    expect(shouldRevealWindow({ windowReady: true, engineSettled: false, waitedMs: SPLASH_MAX_WAIT_MS })).toBe(true);
    expect(shouldRevealWindow({ windowReady: true, engineSettled: false, waitedMs: 3_000 }, 2_000)).toBe(true);
  });
});

describe('the splash page', () => {
  const html = splashHtml();

  it('is self-contained and locked down', () => {
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/<(img|link)\b/);
  });

  it('has a status line the shell can update', () => {
    expect(html).toContain('id="status"');
    expect(html).toContain('function setStatus');
  });
});
