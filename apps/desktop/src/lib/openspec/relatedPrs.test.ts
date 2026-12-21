import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PullRequest, RelatedPrState } from '@howlness/protocol';
import { authorLabel, mergeRelatedPrs, openListHint, openPrRows, parsePrNumber, reasonTone, relatedChips, relatedPrsActions, untracked } from './relatedPrs';

const pr = (patch: Partial<RelatedPrState> = {}): RelatedPrState => ({
  host: 'github.com', repo: 'acme/lib', number: 7, title: 'Add the pricing client', url: 'https://github.com/acme/lib/pull/7',
  state: 'OPEN', draft: false, base: 'main', approvals: 1, requiredApprovals: 2, approval: { tone: 'info', text: 'Approved 1/2' },
  behindBy: 0, conflict: null, readAt: '2026-01-01T00:00:00.000Z', error: null, ...patch,
});

describe('relatedChips', () => {
  it('shows approvals and how far an open PR is behind its base', () => {
    expect(relatedChips(pr({ behindBy: 3 })).map((chip) => [chip.id, chip.text, chip.tone])).toEqual([['approval', 'Approved 1/2', 'info'], ['behind', '3 behind', 'warn']]);
    expect(relatedChips(pr()).find((chip) => chip.id === 'behind')).toMatchObject({ text: 'Up to date' });
    expect(relatedChips(pr({ behindBy: null, approval: null })).map((chip) => chip.id)).toEqual([]);
    expect(relatedChips(pr({ draft: true, approval: { tone: 'bad', text: 'Approvals 0/2' } })).map((chip) => [chip.id, chip.tone])).toEqual([['draft', ''], ['approval', 'err'], ['behind', '']]);
  });

  it('leads with a merge conflict, whatever else the row says', () => {
    expect(relatedChips(pr({ conflict: true, base: 'develop', draft: true })).map((chip) => [chip.id, chip.text, chip.tone, chip.icon]))
      .toEqual([['conflict', 'Conflicts', 'err', 'triangle-alert'], ['draft', 'Draft', '', undefined], ['approval', 'Approved 1/2', 'info', 'check'], ['behind', 'Up to date', '', 'git-branch']]);
    expect(relatedChips(pr({ conflict: true })).find((chip) => chip.id === 'conflict')?.title).toContain('conflicts with main');
    // Unknown (null) and a PR that is not open say nothing about conflicts.
    expect(relatedChips(pr({ conflict: null })).some((chip) => chip.id === 'conflict')).toBe(false);
    expect(relatedChips(pr({ conflict: true, state: 'MERGED' })).map((chip) => chip.id)).toEqual(['merged']);
    expect(relatedChips(pr({ conflict: true, state: 'CLOSED' })).map((chip) => chip.id)).toEqual(['closed']);
  });

  it('says only merged or closed once the PR is done, and nothing for a row that could not be read', () => {
    expect(relatedChips(pr({ state: 'MERGED' })).map((chip) => chip.text)).toEqual(['Merged']);
    expect(relatedChips(pr({ state: 'CLOSED' })).map((chip) => chip.text)).toEqual(['Closed']);
    expect(relatedChips(pr({ state: null, error: 'boom' }))).toEqual([]);
  });
});

describe('mergeRelatedPrs', () => {
  it('keeps what was last known about a row whose new read failed, with the new error', () => {
    const merged = mergeRelatedPrs([pr({ behindBy: 2 })], [pr({ state: null, title: null, approval: null, behindBy: null, error: 'rate limited' })]);
    expect(merged[0]).toMatchObject({ title: 'Add the pricing client', state: 'OPEN', behindBy: 2, error: 'rate limited' });
  });

  it('takes a good read as it is, keeps a first failed read, and follows the new list', () => {
    const fresh = pr({ behindBy: 0 });
    expect(mergeRelatedPrs([pr({ behindBy: 2 })], [fresh])).toEqual([fresh]);
    const failed = pr({ state: null, title: null, error: 'boom' });
    expect(mergeRelatedPrs(null, [failed])).toEqual([failed]);
    expect(mergeRelatedPrs([pr({ number: 7 })], [pr({ number: 8, state: null, error: 'x' })])[0]).toMatchObject({ number: 8, error: 'x', state: null });
  });
});

describe('parsePrNumber', () => {
  it('reads a number, #number and a pull request link', () => {
    expect(parsePrNumber('12')).toBe(12);
    expect(parsePrNumber(' #12 ')).toBe(12);
    expect(parsePrNumber('https://github.com/acme/lib/pull/12/files')).toBe(12);
    expect(parsePrNumber('')).toBeNull();
    expect(parsePrNumber('0')).toBeNull();
    expect(parsePrNumber('twelve')).toBeNull();
  });
});

describe('an archived change\'s Related PRs and detail panel', () => {
  const column = readFileSync(new URL('./ChangeGraphColumn.svelte', import.meta.url), 'utf8');
  const related = readFileSync(new URL('./RelatedPrs.svelte', import.meta.url), 'utf8');

  it('leaves adding and removing out for an archived change and keeps reading its list', () => {
    expect(relatedPrsActions(false)).toEqual({ add: true, remove: true, refresh: true });
    expect(relatedPrsActions(true)).toEqual({ add: false, remove: false, refresh: true });
    expect(related).toContain('const actions = $derived(relatedPrsActions(archived));');
    expect(related).toContain('{#if actions.add}');
    expect(related).toContain('{#if actions.remove}');
    expect(related).toContain('This change is archived: its related pull requests are read-only.');
  });

  it('opens the same detail panels on an archived change as on an active one', () => {
    // Both branches of the merged column hand the graph its lane/step details and render the trunk/other panel.
    expect(column.match(/openDetails=\{openDetails\} laneDetail=\{laneStepDetail\}/g)?.length).toBe(2);
    expect(column.match(/\{#if zoom && detail\}\{@render stepDetail\(zoom, zoom\.lane !== null \? zoom\.lane : zoom\.id === TRACK_ID \|\| zoom\.body === 'related' \? 'other' : 'trunk', detail\)\}\{\/if\}/g)?.length).toBe(2);
    expect(column).toContain('<RelatedPrs {scopeId} change={detail.name} archived={detail.archived} />');
    // An archived change's standing Checks strip steps aside while an Apply panel (which carries it) is open.
    expect(column).toMatch(/\{#if !checksInDetail\}<div class="cg-archived-checks">/);
  });
});

describe('the pick list of a repo', () => {
  const open = (number: number): PullRequest => ({ number, title: `PR ${number}`, url: '', draft: false, state: 'OPEN' });
  const tracked = [{ host: 'GHE.example', repo: 'PRICE/Api', number: 2 }];

  it('puts the PRs that look related first, best reason first, and leaves out the tracked ones', () => {
    const rows = openPrRows([open(1), open(2), open(3), open(4), open(5)], {
      3: [{ kind: 'mention', label: 'mentioned in proposal' }],
      4: [{ kind: 'branch', label: 'same branch' }, { kind: 'key', label: 'K-1 in branch' }],
      2: [{ kind: 'branch', label: 'same branch' }],
    }, 'ghe.example', 'price/api', tracked);
    expect(rows.map((row) => row.pr.number)).toEqual([4, 3, 1, 5]);
    expect(rows[0]!.reasons).toHaveLength(2);
  });

  it('drops tracked suggestions whatever the case of host and repo', () => {
    const candidates = [{ host: 'ghe.example', repo: 'price/api', number: 2 }, { host: 'ghe.example', repo: 'price/api', number: 3 }];
    expect(untracked(candidates, tracked).map((item) => item.number)).toEqual([3]);
  });

  it('names who opened a PR by their profile name, the login only when there is no name, and nothing without an author', () => {
    expect(authorLabel({ author: { login: 'octocat', name: 'Mona Lisa' } })).toEqual({ name: 'Mona Lisa', login: 'octocat' });
    expect(authorLabel({ author: { login: 'octocat', name: null } })).toEqual({ name: 'octocat', login: 'octocat' });
    expect(authorLabel({ author: { login: 'octocat', name: '  ' } })).toEqual({ name: 'octocat', login: 'octocat' });
    expect(authorLabel({ author: { login: ' octocat ' } })).toEqual({ name: 'octocat', login: 'octocat' });
    expect(authorLabel({})).toBeNull();
    expect(authorLabel({ author: { login: '', name: 'Nobody' } })).toBeNull();
  });

  it('tones the strong reasons and explains a bare "not found" as an engine that is older than the window', () => {
    expect(reasonTone({ kind: 'branch', label: '' })).toBe('info');
    expect(reasonTone({ kind: 'mention', label: '' })).toBe('');
    expect(openListHint('not found')).toMatch(/restart howlness/);
    expect(openListHint('gh: HTTP 404: Not Found')).toBe('gh: HTTP 404: Not Found');
  });
});
