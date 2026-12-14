import type { JiraRefInfo } from '@howlness/protocol';

const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const FOUND_MS = 30 * 60_000;
const MISSED_MS = 60_000;
const TIMEOUT_MS = 8_000;

type Fetcher = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

interface Cached {
  at: number;
  info?: JiraRefInfo;
  error?: string;
}

/**
 * The title and status of a Jira issue, read from Jira itself (`/rest/api/2/issue/<key>`, with the personal token the
 * Jira MCP preset uses) and kept for half an hour, so a card never depends on what an agent wrote next to the key.
 * A failed lookup is remembered for a minute so a hovered chip does not hammer Jira.
 */
export class JiraRefs {
  readonly #cache = new Map<string, Cached>();
  readonly #inflight = new Map<string, Promise<JiraRefInfo>>();

  constructor(private readonly options: { base: () => string | null | undefined; token: () => string | undefined; fetcher?: Fetcher; now?: () => number }) {}

  async get(rawKey: string): Promise<JiraRefInfo> {
    const key = rawKey.trim().toUpperCase();
    if (!KEY.test(key)) throw new Error('Needs a Jira key such as ABC-123.');
    const base = this.options.base()?.trim().replace(/\/+$/, '');
    if (!base) throw new Error('Set the Jira site URL in Settings.');
    const token = this.options.token();
    if (!token) throw new Error('JIRA_PERSONAL_TOKEN is not set (Settings → Secrets).');
    const now = this.options.now?.() ?? Date.now();
    const id = `${base}/${key}`;
    const cached = this.#cache.get(id);
    if (cached?.info && now - cached.at < FOUND_MS) return cached.info;
    if (cached?.error && now - cached.at < MISSED_MS) throw new Error(cached.error);
    const running = this.#inflight.get(id);
    if (running) return running;
    const next = this.#fetch(base, key, token)
      .then((info) => {
        this.#cache.set(id, { at: now, info });
        return info;
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        this.#cache.set(id, { at: now, error: message });
        throw error;
      })
      .finally(() => this.#inflight.delete(id));
    this.#inflight.set(id, next);
    return next;
  }

  async #fetch(base: string, key: string, token: string): Promise<JiraRefInfo> {
    const fetcher = this.options.fetcher ?? (fetch as unknown as Fetcher);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetcher(`${base}/rest/api/2/issue/${encodeURIComponent(key)}?fields=summary,status`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(response.status === 404 ? `${key} was not found in Jira.` : `Jira answered ${response.status}.`);
      const body = (await response.json()) as { fields?: { summary?: unknown; status?: { name?: unknown } } };
      const title = typeof body.fields?.summary === 'string' ? body.fields.summary.trim() : '';
      if (!title) throw new Error(`Jira gave no title for ${key}.`);
      const status = body.fields?.status?.name;
      return { key, title, ...(typeof status === 'string' && status ? { status } : {}), url: `${base}/browse/${key}` };
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw new Error('Jira did not answer in time.');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}
