import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ port, token }) => {
    (window as unknown as { __HOWLNESS_ENGINE__: { port: number; token: string } }).__HOWLNESS_ENGINE__ = { port, token };
  }, { port: Number(process.env.E2E_ENGINE_PORT), token: 'e2e-token' });
});

test('the key field in Settings → Models follows the backend being picked', async ({ page }) => {
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 90_000 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const backend = page.getByRole('region', { name: 'Models', exact: true });
  const openRouterKey = backend.getByRole('textbox', { name: 'OpenRouter API key' });
  const deepSeekKey = backend.getByRole('textbox', { name: 'DeepSeek API key' });

  await backend.getByRole('radio', { name: 'OpenRouter' }).click();
  await expect(openRouterKey).toBeVisible();
  await expect(deepSeekKey).toHaveCount(0);

  await backend.getByRole('radio', { name: 'DeepSeek' }).click();
  await expect(deepSeekKey).toBeVisible();
  await expect(openRouterKey).toHaveCount(0);

  await backend.getByRole('radio', { name: 'OpenRouter' }).click();
  await expect(openRouterKey).toBeVisible();
  await expect(deepSeekKey).toHaveCount(0);
});
