import { describe, expect, it } from 'vitest';
import type { ChangePrCommentsEntry, LocalEnvLink, LocalEnvService, PullRequest, TargetRepo } from '@howlness/protocol';
import { groupEnv, prAttention, prEntryOf, repoOfService, shortEnvName, shortRepoNames } from './repoGroups';

const target = (name: string, repo: string | null, self = false): TargetRepo => ({
  name, self, source: 'change', scopeId: null, scopeLabel: null, host: 'github.com', repo, dir: null, worktree: null,
  state: 'ready', current: null, changed: 0, note: null, suggest: null, pr: null,
});
const service = (name: string, repo: string | null = null, remote = false): LocalEnvService => ({
  name, repo, remote, port: null, url: '', status: 'stopped', detail: '', canStart: false, canStop: false, startCommand: null, stopCommand: null, stopsByPort: false,
  log: null, namespace: null, deployment: null, feature: null,
});
const link = (from: string, to: string, repo: string | null = null): LocalEnvLink => ({
  id: `${from}>${to}`, type: 'file', from, to, setting: '', key: '', value: '', unlinkValue: null, file: null, repo, status: 'linked',
  detail: '', canToggle: true, canUnlink: true, toRemote: false, namespace: null, configmap: null, checkedAt: null, auto: false,
  hasCheck: false, checkFailed: false,
});
const pr = (extra: Partial<PullRequest> = {}): PullRequest => ({ number: 1, title: 't', url: 'u', draft: false, state: 'OPEN', ...extra });
const entry = (name: string, extra: Partial<ChangePrCommentsEntry> = {}): ChangePrCommentsEntry => ({
  name, store: false, host: null, repo: null, dir: null, pr: null, comments: null, open: 0, error: null, ...extra,
});

const ui = target('equipment-planning-ui', 'ACME/equipment-planning-ui');
const agg = target('equipment-aggregator', 'acme/equipment-aggregator');
const self = target('specs', 'acme/specs', true);
const targets = [self, ui, agg];

describe('short environment names', () => {
  it('uses the repo aliases and preserves deployment suffixes', () => {
    const names = shortRepoNames(targets);
    expect(shortEnvName('equipment-aggregator-ft-127965', names)).toBe('aggregator-ft-127965');
    expect(shortEnvName('equipment-planning-ui', names)).toBe('planning-ui');
    expect(shortEnvName('equipment-unrelated-ft-127965', names)).toBe('equipment-unrelated-ft-127965');
    expect(shortEnvName('equipment-aggregatorish', names)).toBe('equipment-aggregatorish');
  });

  it('keeps a single repo name intact and chooses the longest matching repo', () => {
    expect(shortEnvName('equipment-aggregator-ft-1', shortRepoNames([agg]))).toBe('equipment-aggregator-ft-1');
    const names = new Map([['equipment-planning', 'planning'], ['equipment-planning-ui', 'ui']]);
    expect(shortEnvName('equipment-planning-ui-ft-1', names)).toBe('ui-ft-1');
  });
});

describe('repoOfService', () => {
  it('follows the repo the service names', () => {
    expect(repoOfService(service('api', 'acme/specs'), targets)).toBe(self);
    expect(repoOfService(service('web', 'equipment-planning-ui'), targets)).toBe(ui);
  });

  it('falls back to the repo the service name starts with', () => {
    expect(repoOfService(service('equipment-aggregator'), targets)).toBe(agg);
    expect(repoOfService(service('equipment-planning-ui-ft-127965', null, true), targets)).toBe(ui);
  });

  it('prefers the longest repo name and leaves strangers alone', () => {
    const short = target('equipment-planning', 'x/equipment-planning');
    expect(repoOfService(service('equipment-planning-ui-ft-1'), [short, ui])).toBe(ui);
    expect(repoOfService(service('equipment-planning-ft-1'), [short, ui])).toBe(short);
    expect(repoOfService(service('ft-api'), targets)).toBeNull();
  });
});

describe('groupEnv', () => {
  it('puts services and their links under their repo, the rest under other', () => {
    const groups = groupEnv(targets,
      [service('equipment-aggregator'), service('equipment-planning-ui'), service('equipment-planning-ui-ft-9', null, true), service('ft-api', null, true)],
      [link('equipment-planning-ui', 'equipment-aggregator'), link('ft-ui', 'ft-api'), link('ghost', 'equipment-aggregator', 'acme/equipment-aggregator')]);
    expect(groups.byRepo.get('equipment-planning-ui')!.services.map((item) => item.name)).toEqual(['equipment-planning-ui', 'equipment-planning-ui-ft-9']);
    expect(groups.byRepo.get('equipment-planning-ui')!.links.map((item) => item.to)).toEqual(['equipment-aggregator']);
    expect(groups.byRepo.get('equipment-aggregator')!.services.map((item) => item.name)).toEqual(['equipment-aggregator']);
    expect(groups.byRepo.get('equipment-aggregator')!.links.map((item) => item.from)).toEqual(['ghost']);
    expect(groups.other.services.map((item) => item.name)).toEqual(['ft-api']);
    expect(groups.other.links.map((item) => item.from)).toEqual(['ft-ui']);
  });

  it('keeps a link with the service it starts from even when that service has no repo', () => {
    const groups = groupEnv(targets, [service('mock')], [link('mock', 'equipment-aggregator', 'acme/equipment-aggregator')]);
    expect(groups.other.links).toHaveLength(1);
  });
});

describe('prEntryOf and prAttention', () => {
  const entries = [entry('specs', { store: true }), entry('equipment-planning-ui'), entry('equipment-aggregator')];

  it('matches the store entry to the store itself, others by name', () => {
    expect(prEntryOf(self, entries)).toBe(entries[0]);
    expect(prEntryOf(ui, entries)).toBe(entries[1]);
  });

  it('is null when there is nothing to do', () => {
    expect(prAttention(pr(), entry('a', { comments: { items: [], complete: true } as never, open: 0 }))).toBeNull();
    expect(prAttention(null, null)).toBeNull();
  });

  it('counts open comments, failing checks and a change request', () => {
    expect(prAttention(pr({ checks: { passing: 3, failing: 2, pending: 0 } }), null)).toEqual({ open: 0, unresolved: 0, failing: 2, changesRequested: false, conflicting: false });
    expect(prAttention(pr({ review: 'changes_requested' }), entry('a', { comments: { items: [], complete: true } as never, open: 3 })))
      .toEqual({ open: 3, unresolved: 0, failing: 0, changesRequested: true, conflicting: false });
  });

  it('gives a conflicting pull request a line of its own, with nothing else to report', () => {
    expect(prAttention(pr({ conflict: true }), null)).toEqual({ open: 0, unresolved: 0, failing: 0, changesRequested: false, conflicting: true });
    // GitHub answers UNKNOWN until it has worked mergeability out (and says nothing at all in a list read): no line.
    expect(prAttention(pr({ conflict: undefined }), null)).toBeNull();
    expect(prAttention(pr({ conflict: true, state: 'MERGED' }), null)).toBeNull();
  });

  it('counts answered threads that are not resolved yet', () => {
    const items = [{ kind: 'thread', resolved: false, handledBy: 'author-reply' }, { kind: 'thread', resolved: true, handledBy: 'resolved' }, { kind: 'general', resolved: false, handledBy: null }];
    expect(prAttention(pr(), entry('a', { comments: { items, complete: true } as never, open: 0 })))
      .toEqual({ open: 0, unresolved: 1, failing: 0, changesRequested: false, conflicting: false });
  });

  it('says nothing for a merged or closed pull request', () => {
    expect(prAttention(pr({ state: 'MERGED', checks: { passing: 0, failing: 1, pending: 0 } }), null)).toBeNull();
  });
});
