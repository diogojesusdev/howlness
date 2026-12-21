import type { DeployRun, DeployWorkflow, PrRefInfo, PullRequest, RepoSuggestions, ReviewSuggestion, ReviewSuggestions } from '@howlness/protocol';
import type { SettingsStore } from './config.js';
import { dispatchableWorkflows, dispatchWorkflow, ghAvailable, ghErrorLine, isGitHubHost, listHosts, listPullRequests, prForBranch, prStanding, prSummary, prView, requiredApprovals, reviewPrDetails, searchMyPullRequests, searchPullRequestsByKey, suggestRepos, workflowRun, type JiraPrHit, type PrStanding } from './github.js';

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
  #infoCache = new Map<string, { at: number; value: PrRefInfo }>();
  #infoTtl = 60_000;
  #standingCache = new Map<string, { at: number; value: PrStanding }>();
  #standingTtl = 20_000;
  #checksCache = new Map<string, { at: number; value: { name: string; state: string; url?: string }[] }>();
  #requiredCache = new Map<string, { at: number; value: { count: number | null; readable: boolean } }>();
  #requiredTtl = 60 * 60_000;
  #repoCache = new Map<string, { at: number; value: RepoSuggestions }>();
  #repoTtl = 60_000;
  #suggested: { at: number; value: ReviewSuggestions } | null = null;

  constructor(settings: SettingsStore) {
    this.#settings = settings;
    this.#hosts = settings.get().hosts.filter(isGitHubHost);
    void this.refresh();
  }

  async refresh(roots: string[] = []): Promise<void> {
    this.#gh = await ghAvailable();
    if (!this.#gh) return;
    try {
      const discovered = await listHosts();
      this.#hosts = [...new Set([...this.#hosts, ...discovered])];
      const settings = this.#settings.get();
      // Hosts saved by an older version may be account names; only real host names stay.
      const merged = [...new Set([...settings.hosts.filter(isGitHubHost), ...this.#hosts])];
      if (merged.join(',') !== settings.hosts.join(',')) this.#settings.save({ hosts: merged });
    } catch {
      // gh not signed in yet
    }
    void roots;
  }

  available(): { gh: boolean; hosts: string[] } {
    return { gh: this.#gh, hosts: this.#hosts };
  }

  /**
   * Repos to offer in the Add form: from `host` when one is given (the user typed it), otherwise from every
   * host `gh` knows. One host failing only leaves a note, so a stale GHE login never empties the others.
   */
  async repos(query: string, host = ''): Promise<RepoSuggestions> {
    const key = `${host}\n${query.trim().toLowerCase()}`;
    const cached = this.#repoCache.get(key);
    if (cached && Date.now() - cached.at < this.#repoTtl) return cached.value;
    const hostList = host ? [host] : [...new Set([...this.#settings.get().hosts.filter(isGitHubHost), ...this.#hosts])];
    if (hostList.length === 0) {
      return { repos: [], note: this.#gh ? 'gh is not signed in to any host.' : 'Install the GitHub CLI (gh) to list repos here.' };
    }
    const notes: string[] = [];
    const settled = await Promise.all(hostList.map((name) => suggestRepos({ host: name, query }).catch((error) => {
      notes.push(`${name}: ${ghErrorLine(error)}`);
      return [];
    })));
    // Round-robin across hosts so a long github.com list never pushes every GitHub Enterprise result off the end.
    const repos = [];
    for (let index = 0; settled.some((list) => index < list.length); index += 1) {
      for (const list of settled) if (index < list.length) repos.push(list[index]!);
    }
    const value: RepoSuggestions = { repos, note: notes.length ? notes.join('; ') : null };
    // A failure is not worth remembering: the user may sign in a moment later.
    if (!value.note) this.#repoCache.set(key, { at: Date.now(), value });
    return value;
  }

  /**
   * Open pull requests mentioning a Jira key on every configured host, across every repository the account can read.
   * One host failing only leaves a note, so a stale GHE login never hides the other hosts' pull requests.
   */
  async searchJira(key: string): Promise<{ prs: JiraPrHit[]; notes: string[] }> {
    const hostList = [...new Set([...this.#settings.get().hosts.filter(isGitHubHost), ...this.#hosts])];
    if (hostList.length === 0) {
      return { prs: [], notes: [this.#gh ? 'gh is not signed in to any host.' : 'Install the GitHub CLI (gh) to search pull requests.'] };
    }
    const notes: string[] = [];
    const settled = await Promise.all(hostList.map((name) => searchPullRequestsByKey({ host: name, key }).catch((error) => {
      notes.push(`${name}: ${ghErrorLine(error)}`);
      return [] as JiraPrHit[];
    })));
    return { prs: settled.flat(), notes };
  }

  /**
   * What PR Reviews offers to add: open pull requests that ask for the user's review, then the user's own, across
   * every configured host. One host failing only leaves a note.
   */
  async reviewSuggestions(fresh = false): Promise<ReviewSuggestions> {
    if (!fresh && this.#suggested && Date.now() - this.#suggested.at < this.#repoTtl) return this.#suggested.value;
    const hostList = [...new Set([...this.#settings.get().hosts.filter(isGitHubHost), ...this.#hosts])];
    const notes: string[] = [];
    const settled = await Promise.all(hostList.flatMap((host) => (['requested', 'mine'] as const).map((reason) =>
      searchMyPullRequests({ host, reason }).catch((error) => {
        const note = `${host}: ${ghErrorLine(error)}`;
        if (!notes.includes(note)) notes.push(note);
        return [] as ReviewSuggestion[];
      }))));
    const seen = new Set<string>();
    const items = settled.flat()
      .sort((a, b) => (a.reason === b.reason ? (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') : a.reason === 'requested' ? -1 : 1))
      .filter((item) => {
        const id = `${item.host}/${item.repo}#${item.number}`.toLowerCase();
        return !seen.has(id) && !!seen.add(id);
      });
    const value: ReviewSuggestions = { items, notes };
    if (!notes.length) this.#suggested = { at: Date.now(), value };
    return value;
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

  /** One pull request by number, for a chip's hover card; failures are thrown, never cached. */
  async prInfo(host: string, repo: string, number: number): Promise<PrRefInfo> {
    const key = `${host}/${repo}#${number}`;
    const cached = this.#infoCache.get(key);
    if (cached && Date.now() - cached.at < this.#infoTtl) return cached.value;
    const value = await prSummary({ host, repo, number });
    this.#infoCache.set(key, { at: Date.now(), value });
    return value;
  }

  /** One pull request's standing for the related-PRs section; `fresh` skips the short cache (the refresh button). Failures are thrown, never cached. */
  async prStanding(host: string, repo: string, number: number, fresh = false): Promise<PrStanding> {
    const key = `${host}/${repo}#${number}`;
    const cached = this.#standingCache.get(key);
    if (!fresh && cached && Date.now() - cached.at < this.#standingTtl) return cached.value;
    const value = await prStanding({ host, repo, number });
    this.#standingCache.set(key, { at: Date.now(), value });
    return value;
  }

  /** The open pull requests of a repo, for the picker of the related-PRs section. */
  openPrs(host: string, repo: string): Promise<PullRequest[]> {
    return listPullRequests({ host, repo });
  }

  /** The workflows of a repo that can be dispatched by hand (`on: workflow_dispatch`), with their inputs, as they are on `ref`. */
  workflows(host: string, repo: string, ref?: string): Promise<DeployWorkflow[]> {
    return dispatchableWorkflows({ host, repo, ref });
  }

  /** Starts a manual deploy workflow on a branch; returns the run id when GitHub reports it. */
  deployWorkflow(host: string, repo: string, workflow: string, ref: string, inputs: Record<string, string>): Promise<{ runId: number | null; url: string | null }> {
    return dispatchWorkflow({ host, repo, workflow, ref, inputs });
  }

  /** One run of a deploy workflow: its status, conclusion and GitHub address. */
  deployRun(host: string, repo: string, runId: number): Promise<DeployRun> {
    return workflowRun({ host, repo, runId });
  }

  /**
   * Approving reviews a base branch requires: `count` null when none or unreadable, and `readable` false when the
   * settings could not be read (so the app does not claim "none required"). Settings rarely change, so a readable
   * answer is kept for an hour; an unreadable one is asked again (admin access may have been granted since).
   */
  async requiredApprovals(host: string, repo: string, base: string): Promise<{ count: number | null; readable: boolean }> {
    const key = `${host}/${repo}@${base}`;
    const cached = this.#requiredCache.get(key);
    if (cached && Date.now() - cached.at < this.#requiredTtl) return cached.value;
    const { count, known, readable } = await requiredApprovals({ host, repo, base });
    const value = { count, readable };
    if (known && readable) this.#requiredCache.set(key, { at: Date.now(), value });
    return value;
  }

  /** The checks of one pull request by name, for a change report; failures are thrown, never cached. */
  async prChecks(host: string, repo: string, number: number): Promise<{ name: string; state: string; url?: string }[]> {
    const key = `${host}/${repo}#${number}`;
    const cached = this.#checksCache.get(key);
    if (cached && Date.now() - cached.at < this.#infoTtl) return cached.value;
    const value = reviewPrDetails(await prView({ host, repo, number })).checks;
    this.#checksCache.set(key, { at: Date.now(), value });
    return value;
  }
}
