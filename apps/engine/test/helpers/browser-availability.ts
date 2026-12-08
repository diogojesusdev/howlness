/**
 * UI tests need a Chromium the machine can actually start. Chrome/Edge is usually
 * there; when it is not (a bare CI box), the suites skip instead of failing.
 */
export async function detectBrowser(): Promise<boolean> {
  const playwright = await import('playwright-core').catch(() => null) as unknown as {
    chromium?: { launch: (options: Record<string, unknown>) => Promise<{ close: () => Promise<void> }> };
  } | null;
  if (!playwright?.chromium) return false;
  const candidates = [
    ...(process.env.HOWLNESS_BROWSER_PATH ? [{ executablePath: process.env.HOWLNESS_BROWSER_PATH }] : []),
    { channel: 'chrome' },
    { channel: 'msedge' },
    {},
  ];
  for (const options of candidates) {
    try {
      const browser = await playwright.chromium.launch({ ...options, headless: true, timeout: 20_000 });
      await browser.close();
      return true;
    } catch {
      // try the next candidate
    }
  }
  return false;
}
