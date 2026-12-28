import type { JiraRefInfo } from '@howlness/protocol';

const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const FOUND_MS = 30 * 60_000;
const MISSED_MS = 60_000;
const TIMEOUT_MS = 8_000;
/** Jira names the acceptance-criteria field differently in every project; its display name says what it is. */
const ACCEPTANCE_NAME = /\bacceptance criteria\b|^(?:acceptancecriteria|acs?)$/;

type Fetcher = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

interface Cached {
  at: number;
  info?: JiraRefInfo;
  error?: string;
}

interface IssueBody {
  fields?: Record<string, unknown>;
  names?: Record<string, unknown>;
}

const normalName = (name: string) => name.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
const isAcceptanceField = (name: string) => ACCEPTANCE_NAME.test(normalName(name));

/** Whitespace is normalised so a Jira rich-text value reads the same whether it arrived as text, HTML or ADF. */
function plain(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function htmlText(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|blockquote)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}

function listText(items: unknown[], ordered: boolean): string {
  return `${items.map((item, index) => {
    const body = jiraText(item).trimEnd();
    const marker = ordered ? `${index + 1}. ` : '- ';
    return body.split('\n').map((line, lineIndex) => `${lineIndex === 0 ? marker : ' '.repeat(marker.length)}${line}`).join('\n');
  }).join('\n')}\n`;
}

/** Flattens Jira's rich text: an Atlassian Document Format tree, a plain string or an HTML fragment. */
function jiraText(value: unknown): string {
  if (typeof value === 'string') return /<\/?(?:p|div|br|ul|ol|li|h[1-6]|span|strong|em|b|i|a|table|tr|td)\b/i.test(value) ? htmlText(value) : value;
  if (Array.isArray(value)) return value.map(jiraText).join('');
  if (!value || typeof value !== 'object') return '';
  const node = value as { type?: unknown; text?: unknown; content?: unknown; attrs?: unknown };
  if (typeof node.text === 'string') return node.text;
  const type = typeof node.type === 'string' ? node.type : '';
  if (type === 'hardBreak') return '\n';
  if (type === 'rule') return '---\n';
  const attrs = node.attrs && typeof node.attrs === 'object' ? node.attrs as Record<string, unknown> : null;
  if (type === 'mention' && typeof attrs?.text === 'string') return attrs.text;
  const content = Array.isArray(node.content) ? node.content : [];
  if (type === 'bulletList') return listText(content, false);
  if (type === 'orderedList') return listText(content, true);
  const body = content.map(jiraText).join('');
  if (type === 'doc') return body.trim();
  if (type === 'paragraph' || type === 'heading' || type === 'codeBlock') return `${body.trimEnd()}\n`;
  if (type === 'blockquote') return `${body.split('\n').map((line) => (line ? `> ${line}` : line)).join('\n')}\n`;
  return body;
}

/** Some teams write the criteria under an "Acceptance Criteria" heading in the description instead of a field. */
function criteriaInDescription(body: IssueBody): string | null {
  const description = plain(jiraText(body.fields?.description));
  const marker = /(?:^|\n)\s*(?:#{1,6}\s*)?(?:\*\*)?acceptance[ \t]+criteria(?:\*\*)?[ \t]*:?[ \t]*/i.exec(description);
  if (!marker) return null;
  const rest = description.slice(marker.index + marker[0].length);
  const next = /\n\s*(?:#{1,6}\s+\S|[A-Z][A-Za-z /]{1,30}:\s)/m.exec(rest);
  return plain(next ? rest.slice(0, next.index) : rest) || null;
}

function acceptanceCriteria(body: IssueBody): string | null {
  const fields = body.fields ?? {};
  const names = body.names ?? {};
  const candidates: Array<{ id: string; rank: number }> = [];
  for (const [id, raw] of Object.entries(names)) {
    if (typeof raw !== 'string' || !isAcceptanceField(raw)) continue;
    candidates.push({ id, rank: normalName(raw) === 'acceptance criteria' ? 0 : 1 });
  }
  for (const id of Object.keys(fields)) {
    if (!(id in names) && isAcceptanceField(id)) candidates.push({ id, rank: 2 });
  }
  candidates.sort((left, right) => left.rank - right.rank);
  for (const { id } of candidates) {
    const text = plain(jiraText(fields[id]));
    if (text) return text;
  }
  return criteriaInDescription(body);
}

/**
 * The title, status and acceptance criteria of a Jira issue, read from Jira itself (`/rest/api/2/issue/<key>`, with
 * the personal token the Jira MCP preset uses) and kept for half an hour, so a card never depends on what an agent
 * wrote next to the key. A failed lookup is remembered for a minute so a hovered chip does not hammer Jira.
 */
export class JiraRefs {
  readonly #cache = new Map<string, Cached>();
  readonly #inflight = new Map<string, Promise<JiraRefInfo>>();

  constructor(private readonly options: { base: () => string | null | undefined; token: () => string | undefined; fetcher?: Fetcher; now?: () => number }) {}

  async get(rawKey: string, options: { refresh?: boolean } = {}): Promise<JiraRefInfo> {
    const key = rawKey.trim().toUpperCase();
    if (!KEY.test(key)) throw new Error('Needs a Jira key such as ABC-123.');
    const base = this.options.base()?.trim().replace(/\/+$/, '');
    if (!base) throw new Error('Set the Jira site URL in Settings.');
    const token = this.options.token();
    if (!token) throw new Error('JIRA_PERSONAL_TOKEN is not set (Settings → Secrets).');
    const now = this.options.now?.() ?? Date.now();
    const id = `${base}/${key}`;
    // "Try again" must reach Jira, not the failure remembered a moment ago.
    if (options.refresh) this.#cache.delete(id);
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
      const response = await fetcher(`${base}/rest/api/2/issue/${encodeURIComponent(key)}?expand=names&fields=*all`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(response.status === 404 ? `${key} was not found in Jira.` : `Jira answered ${response.status}.`);
      const body = (await response.json()) as IssueBody & { fields?: { summary?: unknown; status?: { name?: unknown }; description?: unknown } };
      const title = typeof body.fields?.summary === 'string' ? body.fields.summary.trim() : '';
      if (!title) throw new Error(`Jira gave no title for ${key}.`);
      const status = body.fields?.status?.name;
      const description = plain(jiraText(body.fields?.description)).slice(0, 8000);
      return {
        key,
        title,
        ...(typeof status === 'string' && status ? { status } : {}),
        acceptanceCriteria: acceptanceCriteria(body),
        ...(description ? { description } : {}),
        url: `${base}/browse/${key}`,
      };
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw new Error('Jira did not answer in time.');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}
