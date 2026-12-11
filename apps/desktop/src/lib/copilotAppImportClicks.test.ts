import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The Copilot import modal is mounted inside the rail's Workspaces header, whose click handler collapses the panel.
// A click in the modal that bubbles out collapses the rail and unmounts the modal, so its backdrop must stop it.
describe('CopilotAppImport modal clicks', () => {
  it('stops clicks at the backdrop so they never reach the Workspaces header', () => {
    const source = readFileSync(new URL('./components/CopilotAppImport.svelte', import.meta.url), 'utf8');
    const backdrop = source.split('\n').find((line) => line.includes('hl-modal-backdrop'));
    expect(backdrop).toBeDefined();
    expect(backdrop).toContain('event.stopPropagation()');
  });
});
