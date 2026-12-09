import net from 'node:net';

/**
 * A browser started outside the engine, with remote debugging on, so the test can
 * prove `ui_open({ cdp })` drives an existing window and leaves it running.
 *
 * Spawning Chrome directly is flaky inside this repo's sandbox, so Playwright starts
 * the process; the engine still only sees a CDP endpoint, exactly like a user's
 * browser or the desktop window started with HOWLNESS_CDP_PORT.
 */
export interface CdpBrowser {
  endpoint: string;
  close: () => Promise<void>;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

export async function startBrowserWithCdp(): Promise<CdpBrowser> {
  const playwright = await import('playwright-core') as unknown as {
    chromium: { launch: (options: Record<string, unknown>) => Promise<{ close: () => Promise<void> }> };
  };
  const port = await freePort();
  const args = [`--remote-debugging-port=${port}`];
  const candidates: Array<Record<string, unknown>> = [
    { channel: 'chrome', headless: true, args },
    { channel: 'msedge', headless: true, args },
    { headless: true, args },
  ];
  let browser: { close: () => Promise<void> } | null = null;
  let lastError: unknown = null;
  for (const options of candidates) {
    try {
      browser = await playwright.chromium.launch({ ...options, timeout: 30_000 });
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!browser) throw lastError instanceof Error ? lastError : new Error('could not start a browser with remote debugging');

  const endpoint = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${endpoint}/json/version`, { signal: AbortSignal.timeout(500) });
      if (response.ok) return { endpoint, close: () => browser.close() };
    } catch {
      // not listening yet
    }
    await sleep(150);
  }
  await browser.close();
  throw new Error(`the browser did not open its debugging port at ${endpoint}`);
}
