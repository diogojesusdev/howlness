import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

// The Copilot import dialog is mounted inside the rail's Workspaces header, whose click handler collapses the panel.
// A click in the dialog that bubbles out collapses the rail and unmounts it, so the shared backdrop must stop it.
describe('dialog clicks', () => {
  it('stop at the shared backdrop, so they never reach what the dialog is mounted in', () => {
    const line = source('./ui/Dialog.svelte').split('\n').find((text) => text.includes('hl-modal-backdrop'));
    expect(line).toBeDefined();
    expect(source('./ui/Dialog.svelte')).toContain('event.stopPropagation()');
  });

  it('go through the shared Dialog in the Copilot import', () => {
    expect(source('./components/CopilotAppImport.svelte')).toContain('<Dialog');
  });
});
