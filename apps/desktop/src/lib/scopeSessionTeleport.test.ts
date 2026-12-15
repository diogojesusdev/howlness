import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('workspace session teleport', () => {
  it('opens the Sessions view even when the selected session is already on screen', () => {
    const rail = readFileSync(new URL('./components/ScopeRail.svelte', import.meta.url), 'utf8');
    const open = rail.match(/async function openSession\(scopeId: string, session: SessionSummary\) \{([\s\S]*?)\n\}/)?.[1] ?? '';

    expect(open).not.toContain('store.scopeId === scopeId');
    expect(open).toContain("await store.openSession(scopeId, session.id)");

    const store = readFileSync(new URL('./store.svelte.ts', import.meta.url), 'utf8');
    expect(store).toMatch(/async openSession\([\s\S]*?scopeView = 'sessions';/);
  });
});
