import { describe, expect, it } from 'vitest';
import type { PullRequest } from '@howlness/protocol';
import {
  candidateRepos, changeKeys, findCandidates, mentionsIn, reasonsFor, type CandidateContext,
} from '../../src/features/openspec/related-candidates.js';

/**
 * Which open pull requests look related to a change: same branch, a Jira key in the branch, a mention in the change's
 * files, or the branch an own repo is on. Never read from GitHub here: the open PRs are a stub.
 */
const pr = (number: number, headRef: string, patch: Partial<PullRequest> = {}): PullRequest => ({
  number, title: `PR ${number}`, url: `https://ghe.example/PRICE/api/pull/${number}`, draft: false, state: 'OPEN', headRef, ...patch,
});

const context = (patch: Partial<CandidateContext> = {}): CandidateContext => ({
  branch: 'feat/sprint-129304-pricing',
  keys: ['SPRINT-129304'],
  own: [{ host: 'ghe.example', repo: 'PRICE/app', current: 'feat/sprint-129304-pricing' }],
  ownPrs: new Set(['ghe.example/price/app#1']),
  mentions: [],
  ...patch,
});

describe('change keys', () => {
  it('reads the key from the change name or branch, in any case', () => {
    expect(changeKeys({ name: 'sprint-129304-pricing', branch: 'feat/x' })).toEqual(['SPRINT-129304']);
    expect(changeKeys({ name: 'harden-auth', branch: 'PROJ-42/auth' })).toEqual(['PROJ-42']);
  });

  it('falls back to the first keys in the text, and skips words that only look like keys', () => {
    expect(changeKeys({ name: 'harden-auth', branch: 'feat/harden-auth', proposal: 'See ISO-27001 and SPRINT-100, SPRINT-101.' })).toEqual(['SPRINT-100', 'SPRINT-101']);
    expect(changeKeys({ name: 'harden-auth', branch: 'feat/harden-auth' })).toEqual([]);
  });
});

describe('PR mentions', () => {
  it('finds URLs with their host and short owner/repo#N references once each', () => {
    const text = 'Needs https://ghe.example/PRICE/equipment-aggregator/pull/12 and acme/lib#9, again acme/lib#9. Not src/a#3x.';
    expect(mentionsIn(text, 'proposal')).toEqual([
      { host: 'ghe.example', repo: 'PRICE/equipment-aggregator', number: 12, file: 'proposal' },
      { host: null, repo: 'acme/lib', number: 9, file: 'proposal' },
    ]);
  });
});

describe('reasons for a pull request', () => {
  it('ranks the same branch over a key, a mention and an own repo branch', () => {
    const both = context({ mentions: [{ host: null, repo: 'PRICE/api', number: 5, file: 'design' }] });
    expect(reasonsFor({ number: 5, headRef: 'feat/sprint-129304-pricing' }, 'ghe.example', 'PRICE/api', both).map((reason) => reason.kind)).toEqual(['branch', 'key', 'mention']);
    expect(reasonsFor({ number: 6, headRef: 'bugfix/SPRINT-129304' }, 'ghe.example', 'PRICE/api', both)).toEqual([{ kind: 'key', label: 'SPRINT-129304 in branch' }]);
    expect(reasonsFor({ number: 5, headRef: 'x' }, 'ghe.example', 'PRICE/api', both)).toEqual([{ kind: 'mention', label: 'mentioned in design' }]);
    expect(reasonsFor({ number: 8, headRef: 'wip/other' }, 'ghe.example', 'PRICE/app', context({ own: [{ host: 'ghe.example', repo: 'PRICE/app', current: 'wip/other' }] })))
      .toEqual([{ kind: 'own', label: 'branch of an own repo' }]);
  });

  it('does not take a longer key for the change key, and never suggests the change\'s own PR', () => {
    expect(reasonsFor({ number: 7, headRef: 'feat/SPRINT-1293045' }, 'ghe.example', 'PRICE/api', context())).toEqual([]);
    expect(reasonsFor({ number: 1, headRef: 'feat/sprint-129304-pricing' }, 'ghe.example', 'PRICE/app', context())).toEqual([]);
  });

  it('keeps a mention to the host it names', () => {
    const named = context({ mentions: [{ host: 'github.com', repo: 'acme/lib', number: 9, file: 'proposal' }] });
    expect(reasonsFor({ number: 9, headRef: 'x' }, 'ghe.example', 'acme/lib', named)).toEqual([]);
    expect(reasonsFor({ number: 9, headRef: 'x' }, 'github.com', 'acme/lib', named)).toHaveLength(1);
  });
});

describe('finding candidates', () => {
  it('lists the repos of the change, of its mentions and of tracked PRs; a short mention uses the own repo\'s host', () => {
    const repos = candidateRepos(context({
      mentions: [{ host: null, repo: 'PRICE/api', number: 5, file: 'proposal' }, { host: 'github.com', repo: 'acme/lib', number: 1, file: 'design' }],
    }), [{ host: 'ghe.example', repo: 'PRICE/other', number: 3 }]);
    expect(repos).toEqual([
      { host: 'ghe.example', repo: 'PRICE/app' }, { host: 'ghe.example', repo: 'PRICE/other' },
      { host: 'ghe.example', repo: 'PRICE/api' }, { host: 'github.com', repo: 'acme/lib' },
    ]);
  });

  it('returns related open PRs best first, leaves out tracked ones, and notes a repo it could not read', async () => {
    const asked: string[] = [];
    const lists: Record<string, PullRequest[]> = {
      'ghe.example/PRICE/app': [pr(1, 'feat/sprint-129304-pricing'), pr(2, 'chore/unrelated')],
      'ghe.example/PRICE/api': [pr(4, 'feat/sprint-129304-pricing'), pr(5, 'fix/SPRINT-129304-x'), pr(6, 'x'), pr(7, 'y', { state: 'MERGED' }), pr(9, 'feat/sprint-129304-pricing')],
    };
    const found = await findCandidates('sprint-129304-pricing', context({
      mentions: [{ host: 'ghe.example', repo: 'PRICE/api', number: 6, file: 'proposal' }, { host: 'ghe.example', repo: 'PRICE/gone', number: 1, file: 'proposal' }, { host: 'ghe.example', repo: 'PRICE/api', number: 7, file: 'proposal' }],
    }), [{ host: 'ghe.example', repo: 'PRICE/api', number: 9 }], {
      openPrs: async (host, repo) => {
        asked.push(`${host}/${repo}`);
        const list = lists[`${host}/${repo}`];
        if (!list) throw new Error('not found');
        return list;
      },
    });
    expect(found.candidates.map((item) => [item.number, item.reasons[0]!.kind])).toEqual([[4, 'branch'], [5, 'key'], [6, 'mention']]);
    expect(found.candidates[0]).toMatchObject({ host: 'ghe.example', repo: 'PRICE/api', title: 'PR 4', headRef: 'feat/sprint-129304-pricing', draft: false });
    expect(found.note).toBe('Could not read PRICE/gone.');
    expect(asked).toContain('ghe.example/PRICE/app');
  });
});
