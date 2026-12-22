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
  it('never pulls the user out of where they are when a session they started turns up late', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
    const store = read('./store.svelte.ts');
    // The store gives up on a late open when the user's place moved since the wait began.
    expect(store).toMatch(/async openSession\([^)]*since\?: number\)[\s\S]*?since !== this\.navEpoch\) return;/);
    expect(store).toMatch(/async selectSession\([^)]*since\?: number\)[\s\S]*?since !== this\.navEpoch\) return;/);
    // Sending a stage draft moves the place too, so a stage prompt still loading cannot reopen the draft over the session.
    expect(store).toMatch(/async startStageDraft\([\s\S]*?const since = \+\+this\.navEpoch;/);
    // Pressing Next claims the place too, so a Change Master still opening cannot silently cancel it.
    expect(read('./openspec/openspec.svelte.ts')).toMatch(/function openStageDraft\([^)]*\): Promise<void> \{[\s\S]*?const since = \+\+store\.navEpoch;/);
    // Every flow that opens what it just started after an await hands the epoch it read before the wait.
    expect(store).toContain('await this.selectSession(session.id, since)');
    expect(store).toContain('await this.selectSession(result.session.id, since)');
    expect(read('./openspec/openspec.svelte.ts')).toContain("await store.openSession(scopeId, session.id, 'expand', since)");
    expect(read('./openspec/codeState.svelte.ts')).toContain("await store.openSession(this.#scopeId, started.id, 'expand', since)");
    expect(read('./openspec/ChecksStrip.svelte')).toContain("await store.openSession(scope, result.started[0].id, 'expand', since)");
  });
  it('unfolds the workspace of a review chat opened in the Workspace tab, even when it is already the selected one', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
    // The chat beside the diff selects the workspace without unfolding it, so selecting it again changes nothing.
    expect(read('./store.svelte.ts')).toMatch(/openReviewSession\([^)]*\): void \{[\s\S]*?this\.scopeRailSelection = 'expand';\s*this\.railReveal\+\+;/);
    expect(read('./components/ScopeRail.svelte')).toContain('void store.railReveal;');
  });
});
