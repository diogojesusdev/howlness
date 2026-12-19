import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startEngine, waitForItem, type Harness, type TimelineLike } from './helpers/engine.js';
import { startFixtureApp, type FixtureApp } from './helpers/fixture-app.js';
import { detectBrowser } from './helpers/browser-availability.js';

/**
 * The whole loop, through the real engine and the deterministic mock provider:
 * the model asks for ui_open, the engine runs a real browser, then screenshots
 * travel back into the chat as attachments the user can open.
 */
let harness: Harness;
let app: FixtureApp;

const browserAvailable = await detectBrowser();

describe.skipIf(!browserAvailable)('agent verifies the UI itself (mock provider)', () => {
  beforeAll(async () => {
    app = await startFixtureApp();
    harness = await startEngine(8793);
  }, 120_000);

  afterAll(async () => {
    await harness?.stop();
    await app?.close();
  });

  it('drives the browser and shows the screenshot in the chat', async () => {
    const scope = await harness.api<{ id: string }>('POST', '/api/scopes', { kind: 'folder', path: harness.workspace });
    const session = await harness.api<{ id: string; state: string }>('POST', `/api/scopes/${scope.id}/sessions`, {
      prompt: `[ui] ${app.url}`,
      title: 'UI verification',
    });

    // No approval card is needed for ui_* tools, so the call completes on its own.
    const open = await waitForItem(
      harness,
      session.id,
      (item) => item.kind === 'tool' && item.name === 'ui_open' && !!item.resultText,
      90_000,
    );
    expect(open.ok, String(open.resultText)).toBe(true);
    expect(open.resultText).toContain('Invoice book');
    expect(open.resultText).toContain('button "Add invoice"');

    const shot = await harness.waitFor(async () => {
      const chat = await harness.api<{ items: TimelineLike[] }>('GET', `/api/sessions/${session.id}/chat`);
      return chat.items.find((item) => item.kind === 'tool' && item.name === 'ui_screenshot' && (item.images?.length ?? 0) > 0) ?? null;
    }, 90_000);
    expect(shot.images).toHaveLength(1);

    const image = shot.images![0]!;
    const response = await fetch(`${harness.base}/api/attachments/${image.id}/raw?token=${harness.token}`);
    expect(response.ok).toBe(true);
    expect(response.headers.get('content-type')).toContain('image/png');
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.subarray(0, 4).toString('hex')).toBe('89504e47');

    const answer = await waitForItem(harness, session.id, (item) => item.kind === 'assistant' && !!item.text, 60_000);
    expect(answer.text).toBeTruthy();
  }, 120_000);
});
