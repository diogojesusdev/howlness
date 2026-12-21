import type { TargetRepo } from '@howlness/protocol';
import { fetchRepos, onOpenSpecChanged } from './openspec.svelte';
import { shortRepoNames } from './repoGroups';

/**
 * The repo labels of each change the rail draws, read once per change and kept fresh on `openspec.changed`, so the
 * rail can shorten a stage subject's repo/service names ("widget-planning-ui → widget-aggregator" → "planning-ui →
 * aggregator") with the same `shortRepoNames`/`shortEnvName` helpers the OpenSpec views use. Until a change's labels
 * are loaded (or when the read fails) callers get null and show the stored subject as it is.
 */
class RailRepos {
  byKey = $state<Record<string, TargetRepo[]>>({});
  #asked = new Set<string>();
  #watching = new Set<string>();

  /** The change's repo labels, or null until loaded; the first call starts one read for that change. */
  labels(scopeId: string, change: string): TargetRepo[] | null {
    const key = `${scopeId}\n${change}`;
    this.#watch(scopeId);
    if (!this.#asked.has(key)) {
      this.#asked.add(key);
      // Not inside the caller's reactive read: loading writes state.
      queueMicrotask(() => void this.load(scopeId, change));
    }
    return this.byKey[key] ?? null;
  }

  /** The short-name map of a change's repos (full base name → short name), or null until its labels are known. */
  names(scopeId: string, change: string): ReadonlyMap<string, string> | null {
    const repos = this.labels(scopeId, change);
    return repos ? shortRepoNames(repos) : null;
  }

  #watch(scopeId: string): void {
    if (this.#watching.has(scopeId)) return;
    this.#watching.add(scopeId);
    onOpenSpecChanged(scopeId, () => void this.#reload(scopeId), 600);
  }

  #reload(scopeId: string): void {
    const prefix = `${scopeId}\n`;
    for (const key of [...this.#asked]) if (key.startsWith(prefix)) void this.load(scopeId, key.slice(prefix.length));
  }

  async load(scopeId: string, change: string): Promise<void> {
    try {
      const data = await fetchRepos(scopeId, change);
      this.byKey = { ...this.byKey, [`${scopeId}\n${change}`]: data.repos };
    } catch {
      // Not an OpenSpec change, or the read failed: the rail keeps the stored subject until labels are known.
    }
  }
}

export const railRepos = new RailRepos();
