import type { PullRequest } from '@howlness/protocol';
import type { SettingsStore } from './config.js';
import { ghAvailable, listHosts, prForBranch } from './github.js';

interface CacheEntry {
  at: number;
  value: PullRequest | null;
}

/** GitHub hosts and pull-request lookups, cached to keep the source-control poll cheap. */
export class GitHubHosts {
  #settings: SettingsStore;
  #gh = false;
  #hosts: string[] = [];
  #prCache = new Map<string, CacheEntry>();
  #prTtl = 30_000;

  constructor(settings: SettingsStore) {
    this.#settings = settings;
    this.#hosts = settings.get().hosts;
    void this.refresh();
  }

  async refresh(roots: string[] = []): Promise<void> {
    this.#gh = await ghAvailable();
    if (!this.#gh) return;
    try {
      const discovered = await listHosts();
      this.#hosts = [...new Set([...this.#hosts, ...discovered])];
      const settings = this.#settings.get();
      const merged = [...new Set([...settings.hosts, ...this.#hosts])];
      if (merged.join(',') !== settings.hosts.join(',')) this.#settings.save({ hosts: merged });
    } catch {
      // gh not signed in yet
    }
    void roots;
  }

  available(): { gh: boolean; hosts: string[] } {
    return { gh: this.#gh, hosts: this.#hosts };
  }

  async prFor(host: string, repo: string, branch: string): Promise<PullRequest | null> {
    if (!host || !repo || !branch || branch === 'main' || branch === 'master') return null;
    const key = `${host}/${repo}#${branch}`;
    const cached = this.#prCache.get(key);
    if (cached && Date.now() - cached.at < this.#prTtl) return cached.value;
    const value = await prForBranch({ host, repo, branch }).catch(() => null);
    this.#prCache.set(key, { at: Date.now(), value });
    return value;
  }
}
