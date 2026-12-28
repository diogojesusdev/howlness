import { describe, expect, it } from 'vitest';
import { filterRepos, mergeRepos, repoSearchReady, serialQueue } from './repoList';

const repo = (host: string, name: string) => ({ host, repo: name });

describe('repoSearchReady', () => {
  it('waits for three characters of text', () => {
    expect(['', ' ', 'a', 'ab', ' ab '].map(repoSearchReady)).toEqual([false, false, false, false, false]);
    expect(['abc', 'acme/', ' veh '].map(repoSearchReady)).toEqual([true, true, true]);
  });
});

describe('filterRepos', () => {
  const list = [repo('h', 'ACME/vehicle-planning-ui'), repo('h', 'ACME/pricing-api'), repo('h', 'me/dotfiles')];
  it('keeps the repos holding every word, in any case', () => {
    expect(filterRepos(list, 'VEHICLE ui').map((item) => item.repo)).toEqual(['ACME/vehicle-planning-ui']);
    expect(filterRepos(list, 'acme').map((item) => item.repo)).toEqual(['ACME/vehicle-planning-ui', 'ACME/pricing-api']);
    expect(filterRepos(list, '')).toHaveLength(3);
  });
});

describe('mergeRepos', () => {
  it('lists a repo once, in the place it first appeared, whatever the case', () => {
    const merged = mergeRepos([repo('h', 'a/one'), repo('h', 'a/two')], [repo('H', 'A/Two'), repo('h', 'a/three')]);
    expect(merged.map((item) => item.repo)).toEqual(['a/one', 'a/two', 'a/three']);
  });
});

describe('serialQueue', () => {
  it('runs tasks one after another and carries on after a failure', async () => {
    const run = serialQueue();
    const order: string[] = [];
    const task = (name: string, ms: number, fail = false) => () => new Promise<string>((resolve, reject) => {
      order.push(`start ${name}`);
      setTimeout(() => { order.push(`end ${name}`); fail ? reject(new Error(name)) : resolve(name); }, ms);
    });
    const results = await Promise.allSettled([run(task('a', 20)), run(task('b', 1, true)), run(task('c', 1))]);
    expect(order).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
  });
});
