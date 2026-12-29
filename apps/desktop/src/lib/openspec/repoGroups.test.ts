import { describe, expect, it } from 'vitest';
import type { ChangePrCommentsEntry, LocalEnvLink, LocalEnvService, PullRequest, TargetRepo } from '@howlness/protocol';
import { groupEnv, prAttention, prEntryOf, repoOfService, rowSubject, shortEnvName, shortRepoNames, shortSessionTitle, shortSubject } from './repoGroups';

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

const ui = target('widget-planning-ui', 'ACME/widget-planning-ui');
const agg = target('widget-aggregator', 'acme/widget-aggregator');
const self = target('specs', 'acme/specs', true);
const targets = [self, ui, agg];

describe('short environment names', () => {
  it('uses the repo aliases and preserves deployment suffixes', () => {
    const names = shortRepoNames(targets);
    expect(shortEnvName('widget-aggregator-ft-127965', names)).toBe('aggregator-ft-127965');
    expect(shortEnvName('widget-planning-ui', names)).toBe('planning-ui');
    expect(shortEnvName('widget-unrelated-ft-127965', names)).toBe('widget-unrelated-ft-127965');
    expect(shortEnvName('widget-aggregatorish', names)).toBe('widget-aggregatorish');
  });

  it('keeps a single repo name intact and chooses the longest matching repo', () => {
    expect(shortEnvName('widget-aggregator-ft-1', shortRepoNames([agg]))).toBe('widget-aggregator-ft-1');
    const names = new Map([['widget-planning', 'planning'], ['widget-planning-ui', 'ui']]);
    expect(shortEnvName('widget-planning-ui-ft-1', names)).toBe('ui-ft-1');
  });
});

describe('short session subjects', () => {
  const names = shortRepoNames(targets);

  it('shortens the linked service names in a link subject, keeping the arrow and unknown names', () => {
    expect(shortSubject('widget-planning-ui → widget-aggregator', names)).toBe('planning-ui → aggregator');
    expect(shortSubject('widget-aggregator-ft-127965 → widget-unrelated-ft-1', names)).toBe('aggregator-ft-127965 → widget-unrelated-ft-1');
  });

  it('shortens every link of a comma-separated refresh job', () => {
    expect(shortSubject('widget-planning-ui → widget-aggregator, widget-aggregator → widget-planning-ui', names))
      .toBe('planning-ui → aggregator, aggregator → planning-ui');
  });

  it('shortens a runbook subject too, and falls back to the raw subject without labels', () => {
    expect(shortSubject('Local env · widget-planning-ui', names)).toBe('Local env · planning-ui');
    expect(shortSubject('widget-planning-ui → widget-aggregator', new Map())).toBe('widget-planning-ui → widget-aggregator');
  });

  it('shortens a stage session label without touching a stored subject used for matching', () => {
    const session = { title: 'Local env · widget-planning-ui → widget-aggregator · harden-auth', openspec: { change: 'harden-auth', stage: 'Local env', subject: 'widget-planning-ui → widget-aggregator' } };
    expect(shortSessionTitle(session, names)).toBe('Local env · planning-ui → aggregator · harden-auth');
    expect(shortSessionTitle(session, null)).toBe(session.title);
    expect(shortSessionTitle({ title: 'Tweak auth copy', openspec: { change: 'harden-auth', stage: null } }, names)).toBe('Tweak auth copy');
  });
});

describe('repoOfService', () => {
  it('follows the repo the service names', () => {
    expect(repoOfService(service('api', 'acme/specs'), targets)).toBe(self);
    expect(repoOfService(service('web', 'widget-planning-ui'), targets)).toBe(ui);
  });

  it('falls back to the repo the service name starts with', () => {
    expect(repoOfService(service('widget-aggregator'), targets)).toBe(agg);
    expect(repoOfService(service('widget-planning-ui-ft-127965', null, true), targets)).toBe(ui);
  });

  it('prefers the longest repo name and leaves strangers alone', () => {
    const short = target('widget-planning', 'x/widget-planning');
    expect(repoOfService(service('widget-planning-ui-ft-1'), [short, ui])).toBe(ui);
    expect(repoOfService(service('widget-planning-ft-1'), [short, ui])).toBe(short);
    expect(repoOfService(service('ft-api'), targets)).toBeNull();
  });
});

describe('groupEnv', () => {
  it('puts services and their links under their repo, the rest under other', () => {
    const groups = groupEnv(targets,
      [service('widget-aggregator'), service('widget-planning-ui'), service('widget-planning-ui-ft-9', null, true), service('ft-api', null, true)],
      [link('widget-planning-ui', 'widget-aggregator'), link('ft-ui', 'ft-api'), link('ghost', 'widget-aggregator', 'acme/widget-aggregator')]);
    expect(groups.byRepo.get('widget-planning-ui')!.services.map((item) => item.name)).toEqual(['widget-planning-ui', 'widget-planning-ui-ft-9']);
    expect(groups.byRepo.get('widget-planning-ui')!.links.map((item) => item.to)).toEqual(['widget-aggregator']);
    expect(groups.byRepo.get('widget-aggregator')!.services.map((item) => item.name)).toEqual(['widget-aggregator']);
    expect(groups.byRepo.get('widget-aggregator')!.links.map((item) => item.from)).toEqual(['ghost']);
    expect(groups.other.services.map((item) => item.name)).toEqual(['ft-api']);
    expect(groups.other.links.map((item) => item.from)).toEqual(['ft-ui']);
  });

  it('keeps a link with the service it starts from even when that service has no repo', () => {
    const groups = groupEnv(targets, [service('mock')], [link('mock', 'widget-aggregator', 'acme/widget-aggregator')]);
    expect(groups.other.links).toHaveLength(1);
  });
});

describe('prEntryOf and prAttention', () => {
  const entries = [entry('specs', { store: true }), entry('widget-planning-ui'), entry('widget-aggregator')];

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

describe('the subject on a rail row', () => {
  it('names only the repo of a Local Env run and writes any other environment out', () => {
    expect(rowSubject('Local env · frontend')).toBe('frontend');
    expect(rowSubject('Local Env · frontend')).toBe('frontend');
    expect(rowSubject('K8s env · frontend')).toBe('K8s env · frontend');
    expect(rowSubject('web → api')).toBe('web → api');
    expect(rowSubject('Local env')).toBe('Local env');
  });

  it('drops the GitHub owner so the repo name gets the width', () => {
    expect(rowSubject('Local env · PRICE/vehicle-planning-ui')).toBe('vehicle-planning-ui');
    expect(rowSubject('K8s env · PRICE/vehicle-planning-ui')).toBe('K8s env · vehicle-planning-ui');
    expect(rowSubject('github.com/PRICE/vehicle-planning-ui')).toBe('vehicle-planning-ui');
    expect(rowSubject('PRICE/a → PRICE/b')).toBe('a → b');
  });

  it('leaves URLs, absolute paths and deeper paths as written', () => {
    expect(rowSubject('https://github.com/PRICE/ui')).toBe('https://github.com/PRICE/ui');
    expect(rowSubject('/srv/repos/ui')).toBe('/srv/repos/ui');
    expect(rowSubject('a/b/c')).toBe('a/b/c');
  });

  it('strips the owner before shortening the shared prefix, and with no names', () => {
    const names = new Map([['vehicle-planning-ui', 'planning-ui'], ['vehicle-planning-agg', 'agg']]);
    expect(shortSubject('Local env · PRICE/vehicle-planning-ui', names)).toBe('Local env · planning-ui');
    expect(shortSubject('PRICE/vehicle-planning-ui → PRICE/vehicle-planning-agg', names)).toBe('planning-ui → agg');
    expect(shortSubject('Local env · PRICE/vehicle-planning-ui', new Map())).toBe('Local env · vehicle-planning-ui');
    expect(shortEnvName('PRICE/vehicle-planning-ui-ft-1', names)).toBe('planning-ui-ft-1');
  });
});
