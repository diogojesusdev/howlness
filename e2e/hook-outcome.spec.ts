import { expect, test } from '@playwright/test';

test('expands outcome text only when it exceeds six displayed lines', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const load = new Function('path', 'return import(path)') as (path: string) => Promise<Record<string, unknown>>;
    const { mount } = await load('/node_modules/.vite/deps/svelte.js') as {
      mount: (component: unknown, options: { target: HTMLElement; props: { runId: string; onClose: () => void } }) => void;
    };
    const { default: Dialog } = await load('/src/lib/components/HookRunDialog.svelte');
    const { store } = await load('/src/lib/store.svelte.ts') as { store: { hookRun: () => Promise<unknown> } };
    store.hookRun = async () => ({
      runId: 'example', hookId: 'tests', name: 'Run tests after edits', trigger: 'after-file-change',
      outcome: 'noted', actions: ['inject-context'], detail: 'one\ntwo\nthree\nfour\nfive\nsix\nseven',
      durationMs: 0, at: new Date().toISOString(), costUsd: 0, answer: '', prompt: '', error: null,
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    mount(Dialog, { target: host, props: { runId: 'example', onClose: () => host.remove() } });
  });

  const dialog = page.getByRole('dialog', { name: 'Agentic hook run' });
  const more = dialog.getByRole('button', { name: 'Show more' });
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  await more.focus();
  await page.keyboard.press('Enter');
  const less = dialog.getByRole('button', { name: 'Show less' });
  await expect(less).toHaveAttribute('aria-expanded', 'true');
  await less.click();

  const text = dialog.locator('.hr-detail');
  await text.evaluate((node) => { node.textContent = 'one\ntwo\nthree\nfour\nfive\nsix'; });
  await expect(more).toHaveCount(0);
  await text.evaluate((node) => { node.textContent += '\nseven'; });
  await expect(more).toHaveCount(1);
});
