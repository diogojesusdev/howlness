import type { RepoSuggestion } from '@howlness/protocol';

/** A search spends a call from GitHub's small per-minute search allowance, so it waits for this much text and a pause. */
export const REPO_SEARCH_MIN = 3;
export const REPO_SEARCH_PAUSE_MS = 450;

/** An empty field asks for the recent list; shorter text than the minimum is only filtered in the list already loaded. */
export const repoSearchReady = (query: string): boolean => query.trim().length >= REPO_SEARCH_MIN;

export const repoKey = (item: { host: string; repo: string }): string => `${item.host}/${item.repo}`.toLowerCase();

/** The repos whose name holds every word typed: the instant answer from a list that is already loaded. */
export function filterRepos(list: RepoSuggestion[], query: string): RepoSuggestion[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((item) => words.every((word) => item.repo.toLowerCase().includes(word)));
}

/** The lists one after another, a repo once (the first place it appears wins). */
export function mergeRepos(...lists: RepoSuggestion[][]): RepoSuggestion[] {
  const seen = new Set<string>();
  const merged: RepoSuggestion[] = [];
  for (const item of lists.flat()) {
    const key = repoKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
}

/** Runs the tasks one at a time in the order given, so adds made in a row never race on what the caller read before them. */
export function serialQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (task) => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
}
