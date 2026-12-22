import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { ChangeSummary, CheckoutResult, SessionSummary } from '@howlness/protocol';
import { changeStateText, changeSubtitle, filterChanges, pickChange, type ChangePickerApi } from './changePicker';

const change = (id: string, over: Partial<ChangeSummary> = {}): ChangeSummary => ({
  id, name: id, title: id, archived: false, archivedOn: null, path: `openspec/changes/${id}`,
  step: 'Apply', stepIndex: 1, label: 'ready', tasks: null, review: null, modifiedAt: null, ...over,
});

const archived = (id: string, name: string, on: string, title: string): ChangeSummary =>
  change(id, { name, title, archived: true, archivedOn: on, path: `openspec/changes/archive/${id}` });

const session = (id = 's-1'): SessionSummary => ({ id, title: 'Switch to feat/x' } as SessionSummary);

/** The picker's collaborators, recording what they were asked. */
function api(over: Partial<ChangePickerApi> = {}) {
  const choose = vi.fn();
  const branchOf = vi.fn(async () => ({ branch: 'feat/next' as string | null, current: 'main' as string | null }));
  const checkout = vi.fn(async (): Promise<CheckoutResult> => ({ ok: true, branch: 'feat/next' }));
  const full: ChangePickerApi = { choose, branchOf, checkout, ...over };
  return { full, choose, branchOf, checkout };
}

describe('what a listed change says about itself', () => {
  it('shows its title unless that only repeats the name, and where it stands', () => {
    expect(changeSubtitle({ name: 'desk-104', title: 'Booking notes field' })).toBe('Booking notes field');
    expect(changeSubtitle({ name: 'add-dark-mode', title: 'Add-dark-mode' })).toBe('');
    expect(changeStateText({ archived: false, label: 'Applying', tasks: { done: 5, total: 9 } })).toBe('Applying 5/9');
    expect(changeStateText({ archived: false, label: 'Ready to verify', tasks: { done: 6, total: 6 } })).toBe('Ready to verify');
    expect(changeStateText({ archived: true, label: 'Archived', tasks: null })).toBe('archived');
  });
});

describe('the change picker list', () => {
  const list = [
    change('harden-auth', { title: 'Harden authentication' }),
    change('add-search', { title: 'Add a search' }),
    archived('2026-11-30-add-profile-photo', 'add-profile-photo', '2026-11-30', 'Add a profile photo'),
  ];

  it('lists the active changes and the archived ones together, in the order given', () => {
    expect(filterChanges(list).map((item) => item.id)).toEqual(['harden-auth', 'add-search', '2026-11-30-add-profile-photo']);
    expect(filterChanges(list).at(-1)?.archived).toBe(true);
  });

  it('filters by the words in a change\'s name or title', () => {
    expect(filterChanges(list, 'auth').map((item) => item.id)).toEqual(['harden-auth']);
    expect(filterChanges(list, 'profile photo').map((item) => item.id)).toEqual(['2026-11-30-add-profile-photo']);
    expect(filterChanges(list, 'add').map((item) => item.id)).toEqual(['add-search', '2026-11-30-add-profile-photo']);
    expect(filterChanges(list, 'nothing here')).toEqual([]);
    expect(filterChanges(list, '  ').length).toBe(list.length);
  });
});

describe('picking a change', () => {
  it('switches the view to an archived change and never checks out a branch', async () => {
    const item = archived('2026-11-30-add-profile-photo', 'add-profile-photo', '2026-11-30', 'Add a profile photo');
    const m = api();
    const outcome = await pickChange('scope', item, 'harden-auth', m.full);
    expect(outcome).toEqual({ kind: 'picked' });
    expect(m.choose).toHaveBeenCalledWith('scope', item.id);
    expect(m.branchOf).not.toHaveBeenCalled();
    expect(m.checkout).not.toHaveBeenCalled();
  });

  it('does nothing more for the change that is already picked', async () => {
    const m = api();
    const outcome = await pickChange('scope', change('harden-auth'), 'harden-auth', m.full);
    expect(outcome).toEqual({ kind: 'picked' });
    expect(m.choose).not.toHaveBeenCalled();
    expect(m.branchOf).not.toHaveBeenCalled();
    expect(m.checkout).not.toHaveBeenCalled();
  });

  it('checks out an active change\'s branch when the checkout is on another one', async () => {
    const m = api();
    const outcome = await pickChange('scope', change('add-search'), 'harden-auth', m.full);
    expect(outcome).toEqual({ kind: 'switched', branch: 'feat/next' });
    expect(m.choose).toHaveBeenCalledWith('scope', 'add-search');
    expect(m.branchOf).toHaveBeenCalledWith('scope', 'add-search');
    expect(m.checkout).toHaveBeenCalledWith('scope', 'feat/next');
  });

  it('leaves the checkout alone when the change\'s branch is already the current one', async () => {
    const m = api({ branchOf: vi.fn(async () => ({ branch: 'feat/next', current: 'feat/next' })) });
    const outcome = await pickChange('scope', change('add-search'), 'harden-auth', m.full);
    expect(outcome).toEqual({ kind: 'picked' });
    expect(m.choose).toHaveBeenCalledWith('scope', 'add-search');
    expect(m.checkout).not.toHaveBeenCalled();
  });

  it('leaves the checkout alone when the change has no branch', async () => {
    const m = api({ branchOf: vi.fn(async () => ({ branch: null, current: 'main' })) });
    const outcome = await pickChange('scope', change('add-search'), 'harden-auth', m.full);
    expect(outcome).toEqual({ kind: 'picked' });
    expect(m.checkout).not.toHaveBeenCalled();
  });

  it('reports a refused or missing branch with the sort-it-out session the checkout started', async () => {
    for (const error of ['error: Your local changes would be overwritten by checkout', 'There is no branch "feat/next" in this checkout.']) {
      const m = api({ checkout: vi.fn(async (): Promise<CheckoutResult> => ({ ok: false, error, session: session() })) });
      const outcome = await pickChange('scope', change('add-search'), 'harden-auth', m.full);
      expect(outcome).toEqual({ kind: 'refused', branch: 'feat/next', error, sessionId: 's-1' });
      expect(m.choose).toHaveBeenCalledWith('scope', 'add-search');
    }
  });

  it('reports a failed branch read or checkout request without losing the switched view', async () => {
    const m = api({ branchOf: vi.fn(async () => { throw new Error('no such change'); }) });
    expect(await pickChange('scope', change('add-search'), 'harden-auth', m.full)).toEqual({ kind: 'failed', error: 'no such change' });
    expect(m.choose).toHaveBeenCalledWith('scope', 'add-search');

    const n = api({ checkout: vi.fn(async () => { throw new Error('engine refused'); }) });
    expect(await pickChange('scope', change('add-search'), 'harden-auth', n.full)).toEqual({ kind: 'failed', error: 'engine refused' });
  });

  it('asks the checkout for the sort-it-out session when the change\'s branch is missing', () => {
    const source = readFileSync(new URL('../components/ChangePicker.svelte', import.meta.url), 'utf8');
    expect(source).toContain('startSessionOnInvalid: true');
    expect(source).toContain('pickChange(scopeId, item, current, pickerApi)');
    expect(source).toContain('data-change');
  });
});
