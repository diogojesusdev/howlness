import type { DeployRun, DeployWorkflow, PrRefInfo, PullRequest, RepoSuggestion, RepoSuggestions } from '@howlness/protocol';
import type { SettingsStore } from './config.js';
import { PR_IN_FLUX_TTL_MS, prTtl, shared } from './pr-freshness.js';
import { dispatchableWorkflows, dispatchWorkflow, ghAvailable, ghErrorLine, isGitHubHost, listHosts, listPullRequests, notStartedReasons, prForBranch, prStanding, prSummary, prView, RateLimited, repoResource, requiredApprovals, reviewPrDetails, searchPullRequestsByKey, suggestRepos, workflowRun, type JiraPrHit, type PrStanding } from './github.js';

/** "40 s" under a minute and a half, whole minutes after: a wait is only ever shown as a rough guide. */
const waitText = (ms: number): string => {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  return seconds < 90 ? `${seconds} s` : `${Math.ceil(seconds / 60)} min`;
};

/** One short line for the note under the repo list: the full gh text is in the logs, not in a narrow form. */
const shortLine = (text: string): string => (text.length > 100 ? `${text.slice(0, 99)}…` : text);

interface CacheEntry {
  at: number;
  /** How long this answer is kept: short while the pull request's CI is in flux (see `prTtl`). */
  ttl: number;
  value: PullRequest | null;
}

/** GitHub hosts and pull-request lookups, cached to keep the source-control poll cheap. */
export class GitHubHosts {
  #settings: SettingsStore;
  #gh = false;
  #hosts: string[] = [];
  #prCache = new Map<string, CacheEntry>();
  #prFlights = new Map<string, Promise<PullRequest | null>>();
  #infoCache = new Map<string, { at: number; value: PrRefInfo }>();
  #infoTtl = 60_000;
  #standingCache = new Map<string, { at: number; value: PrStanding }>();
  #standingTtl = 20_000;
  #checksCache = new Map<string, { at: number; value: { name: string; state: string; url?: string }[] }>();
  #checksFlights = new Map<string, Promise<{ name: string; state: string; url?: string }[]>>();
  #requiredCache = new Map<string, { at: number; value: { count: number | null; readable: boolean } }>();
  #requiredTtl = 60 * 60_000;
  #repoCache = new Map<string, { until: number; value: { repos: RepoSuggestion[]; note: string | null } }>();
  #repoFlights = new Map<string, Promise<{ repos: RepoSuggestion[]; note: string | null }>>();
  /** Until when (epoch ms) a host's search or ordinary allowance is used up, keyed `host\nsearch` or `host\ncore`. */
  #repoLimits = new Map<string, number>();
  #repoTtl = 60_000;
  #repoFailureTtl = 5_000;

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
    const hostList = host ? [host] : [...new Set([...this.#settings.get().hosts.filter(isGitHubHost), ...this.#hosts])];
    if (hostList.length === 0) {
      return { repos: [], note: this.#gh ? 'gh is not signed in to any host.' : 'Install the GitHub CLI (gh) to list repos here.' };
    }
    // Every host is asked, each on its own: one that is rate limited or failing leaves a line, never the others' repos.
    const settled = await Promise.all(hostList.map((name) => this.#hostRepos(name, query)));
    // Round-robin across hosts so a long github.com list never pushes every GitHub Enterprise result off the end.
    const repos = [];
    for (let index = 0; settled.some(({ repos: list }) => index < list.length); index += 1) {
      for (const { repos: list } of settled) if (index < list.length) repos.push(list[index]!);
    }
    const notes = settled.flatMap(({ note }) => (note ? [note] : []));
    return { repos, note: notes.length ? notes.join('\n') : null };
  }

  /**
   * One host's answer for one query. Cached per host and query (so a different host set reuses what it has), asked once
   * while an identical ask is in flight, and not asked at all while GitHub says that host's allowance is used up.
   */
  #hostRepos(host: string, query: string): Promise<{ repos: RepoSuggestion[]; note: string | null }> {
    const text = query.trim();
    const key = `${host}\n${text.toLowerCase()}`;
    const cached = this.#repoCache.get(key);
    if (cached && Date.now() < cached.until) return Promise.resolve(cached.value);
    const limit = `${host}\n${repoResource(text)}`;
    const wait = (this.#repoLimits.get(limit) ?? 0) - Date.now();
    if (wait > 0) return Promise.resolve({ repos: [], note: `${host}: rate limited, try again in about ${waitText(wait)}` });
    let flight = this.#repoFlights.get(key);
    if (!flight) {
      flight = suggestRepos({ host, query: text }).then(
        (repos) => this.#remember(key, { repos, note: null }, this.#repoTtl),
        (error) => {
          if (error instanceof RateLimited) {
            this.#repoLimits.set(`${host}\n${error.resource}`, error.resetAt);
            return { repos: [], note: `${host}: rate limited, try again in about ${waitText(error.resetAt - Date.now())}` };
          }
          // A failure is only worth remembering for a moment: the user may sign in right after.
          return this.#remember(key, { repos: [], note: `${host}: ${shortLine(ghErrorLine(error))}` }, this.#repoFailureTtl);
        },
      ).finally(() => this.#repoFlights.delete(key));
      this.#repoFlights.set(key, flight);
    }
    return flight;
  }

  #remember(key: string, value: { repos: RepoSuggestion[]; note: string | null }, ttl: number) {
    // Typed text makes a new key on every pause: the oldest go first, so the map stays small.
    if (this.#repoCache.size >= 200) this.#repoCache.delete(this.#repoCache.keys().next().value!);
    this.#repoCache.set(key, { until: Date.now() + ttl, value });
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

  async prFor(host: string, repo: string, branch: string): Promise<PullRequest | null> {
    if (!host || !repo || !branch || branch === 'main' || branch === 'master') return null;
    const key = `${host}/${repo}#${branch}`;
    const cached = this.#prCache.get(key);
    if (cached && Date.now() - cached.at < cached.ttl) return cached.value;
    // The graph, the Code section and the report ask together: they share one call per branch.
    return shared(this.#prFlights, key, async () => {
      const value = await prForBranch({ host, repo, branch }).catch(() => null);
      this.#prCache.set(key, { at: Date.now(), ttl: prTtl(value), value });
      return value;
    });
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

  /**
   * The checks of one pull request by name, for a change report; failures are thrown, never cached. The report asks
   * only while something fails, so the answer is kept as briefly as any in-flux CI: the names clear soon after a re-run passes.
   */
  async prChecks(host: string, repo: string, number: number): Promise<{ name: string; state: string; url?: string; notStarted?: string }[]> {
    const key = `${host}/${repo}#${number}`;
    const cached = this.#checksCache.get(key);
    if (cached && Date.now() - cached.at < PR_IN_FLUX_TTL_MS) return cached.value;
    return shared(this.#checksFlights, key, async () => {
      const checks = reviewPrDetails(await prView({ host, repo, number })).checks;
      const reasons = await notStartedReasons({ host, repo, checks });
      const value = checks.map((check) => ({ ...check, ...(reasons.has(check.name) ? { notStarted: reasons.get(check.name)! } : {}) }));
      this.#checksCache.set(key, { at: Date.now(), value });
      return value;
    });
  }
}
