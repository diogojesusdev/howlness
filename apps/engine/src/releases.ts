/**
 * The app's published releases on GitHub: the version a source checkout shows (the latest release) and the release
 * notes of the version the user is on. Public GitHub API, no token; every answer is cached so reopening the dialog (or
 * a state read in the dev window) does not spend GitHub's anonymous rate limit.
 */
import { HOWLNESS_REPO, type AppRelease } from '@howlness/protocol';

const VERSION = /^v?\d+\.\d+\.\d+$/;
const TIMEOUT_MS = 8_000;
const LATEST_TTL = 10 * 60_000;

export type ReleaseFetch = typeof fetch;

export interface ReleaseDeps {
  /** Injected in tests so no test reaches GitHub. */
  fetch?: ReleaseFetch;
  repo?: string;
  timeoutMs?: number;
  latestTtlMs?: number;
  now?: () => number;
}

export class ReleaseError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** The app version `value` names, without a leading `v`; throws for anything else (it goes into a GitHub URL). */
export function releaseVersion(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!VERSION.test(text)) throw new ReleaseError(400, 'The version must look like 0.1.252.');
  return text.replace(/^v/, '');
}

/** A GitHub release JSON answer as the app reads it, or null when it is not one. */
export function parseRelease(input: unknown, repo = HOWLNESS_REPO): AppRelease | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Record<string, unknown>;
  const tag = typeof raw.tag_name === 'string' ? raw.tag_name.trim() : '';
  if (!VERSION.test(tag)) return null;
  const version = tag.replace(/^v/, '');
  const notes = typeof raw.body === 'string' ? raw.body : '';
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `howlness v${version}`;
  const url = typeof raw.html_url === 'string' && /^https:\/\/github\.com\//.test(raw.html_url)
    ? raw.html_url
    : `https://github.com/${repo}/releases/tag/v${version}`;
  const publishedAt = typeof raw.published_at === 'string' && raw.published_at.trim() ? raw.published_at : null;
  return { version, tag: `v${version}`, name, notes, url, publishedAt };
}

export function releaseService(deps: ReleaseDeps = {}) {
  const repo = deps.repo ?? HOWLNESS_REPO;
  const fetchImpl: ReleaseFetch = deps.fetch ?? fetch;
  const timeoutMs = deps.timeoutMs ?? TIMEOUT_MS;
  const latestTtlMs = deps.latestTtlMs ?? LATEST_TTL;
  const now = deps.now ?? Date.now;
  const notesCache = new Map<string, AppRelease>();
  const pending = new Map<string, Promise<AppRelease>>();
  let latest: { release: AppRelease; at: number } | null = null;
  let latestPending: Promise<AppRelease> | null = null;

  async function read(path: string, missing: string): Promise<AppRelease> {
    let response: Response;
    try {
      response = await fetchImpl(`https://api.github.com/repos/${repo}${path}`, {
        headers: { accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'user-agent': 'howlness' },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new ReleaseError(502, `Could not reach GitHub: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (response.status === 404) throw new ReleaseError(404, missing);
    if (response.status === 403 || response.status === 429) {
      throw new ReleaseError(429, 'GitHub is rate-limiting this machine. Wait a minute and try again.');
    }
    if (!response.ok) throw new ReleaseError(502, `GitHub returned ${response.status} while reading the release.`);
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      throw new ReleaseError(502, 'GitHub sent an answer that was not JSON.');
    }
    const release = parseRelease(data, repo);
    if (!release) throw new ReleaseError(502, 'GitHub sent an answer that was not a release.');
    return release;
  }

  const remember = (release: AppRelease): AppRelease => {
    notesCache.set(release.version, release);
    return release;
  };

  async function loadLatest(): Promise<AppRelease> {
    const release = remember(await read('/releases/latest', 'GitHub has no published release of howlness yet.'));
    latest = { release, at: now() };
    return release;
  }

  async function loadNotes(version: string): Promise<AppRelease> {
    return remember(await read(`/releases/tags/v${encodeURIComponent(version)}`, `Release notes for v${version} are not on GitHub yet.`));
  }

  return {
    /** The latest published release; cached for `latestTtlMs`. */
    async latest(): Promise<AppRelease> {
      if (latest && now() - latest.at < latestTtlMs) return latest.release;
      if (latestPending) return latestPending;
      latestPending = loadLatest().finally(() => { latestPending = null; });
      return latestPending;
    },
    /** The notes of one app version, cached for the engine's lifetime. */
    async notes(value: unknown): Promise<AppRelease> {
      const version = releaseVersion(value);
      const cached = notesCache.get(version);
      if (cached) return cached;
      const inFlight = pending.get(version);
      if (inFlight) return inFlight;
      const request = loadNotes(version).finally(() => { pending.delete(version); });
      pending.set(version, request);
      return request;
    },
  };
}
