/**
 * Reference chips: a pull request, a Jira issue or an OpenSpec task shown as a small labelled pill instead of a plain
 * link. Pure string work (no store, no DOM), so it is unit-tested; `markdown.ts` calls it while it renders, and
 * `components/RefHover.svelte` shows the hover card for the `data-ref` attributes written here.
 */
import { parsePrRef, type InternalTarget } from './internalLinks';

export interface ChipContext {
  /** The OpenSpec change of the open session; it completes `task 10.3` and tells which Jira project the user works in. */
  change: string | null;
  /** `https://jira.example.com`, from Settings. */
  jiraBase: string | null;
}

export const NO_CHIPS: ChipContext = { change: null, jiraBase: null };

type PrTarget = Extract<InternalTarget, { kind: 'pr' }>;
export type ChipTarget = Extract<InternalTarget, { kind: 'pr' | 'jira' | 'task' | 'artifact' }>;

/** What earlier messages taught us about Jira: the site, project prefixes, and the titles the agent wrote. */
const learned = { base: null as string | null, prefixes: new Set<string>(), titles: new Map<string, string>() };
/**
 * Bumped whenever a render teaches the chips something new. `renderMarkdown` caches its HTML by text and chips, and a
 * body rendered before a Jira base was learned would keep its bare label: the version is part of that key.
 */
let learnedVersion = 0;

/** Changes when a render can no longer be reused: see `learnedVersion`. */
export function chipContextVersion(): number {
  return learnedVersion;
}

export function learnJira(key: string, info: { base?: string | null; title?: string | null } = {}): void {
  const prefix = /^([A-Z][A-Z0-9]+)-\d+$/.exec(key)?.[1];
  let changed = false;
  if (prefix && !learned.prefixes.has(prefix)) {
    learned.prefixes.add(prefix);
    changed = true;
  }
  if (info.base) {
    const base = info.base.replace(/\/+$/, '');
    if (base !== learned.base) {
      learned.base = base;
      changed = true;
    }
  }
  if (info.title?.trim()) {
    const title = info.title.trim();
    if (learned.titles.get(key) !== title) {
      learned.titles.set(key, title);
      changed = true;
    }
  }
  if (changed) learnedVersion += 1;
}

export function jiraTitle(key: string): string | null {
  return learned.titles.get(key) ?? null;
}

export function jiraUrl(key: string, ctx: Pick<ChipContext, 'jiraBase'>): string | null {
  const base = (ctx.jiraBase ?? learned.base)?.replace(/\/+$/, '');
  return base ? `${base}/browse/${key}` : null;
}

export function resetLearnedJira(): void {
  learned.base = null;
  learned.prefixes.clear();
  learned.titles.clear();
  learnedVersion += 1;
}

/** `PROJ-123-add-thing` belongs to Jira issue `PROJ-123`; an archived change's dated folder id (`2026-12-21-…`) reads the same key. */
export function changeJiraKey(change: string | null | undefined): string | null {
  const plain = (change ?? '').replace(/^\d{4}-\d{2}-\d{2}-/, '');
  return /^([A-Za-z][A-Za-z0-9]+-\d+)(?:-|$)/.exec(plain)?.[1]?.toUpperCase() ?? null;
}

export function parseJiraUrl(url: string): { base: string; key: string } | null {
  const match = /^(https?:\/\/[^/]+)(?:\/[^?#]*)?\/browse\/([A-Za-z][A-Za-z0-9]+-\d+)\b/.exec(url.trim());
  return match ? { base: match[1]!, key: match[2]!.toUpperCase() } : null;
}

export function prUrl(target: PrTarget): string | null {
  return target.host ? `https://${target.host}/${target.repo}/pull/${target.number}` : null;
}

/** The `howlness:` link that stands for a chip target. */
export function chipHref(target: ChipTarget): string {
  if (target.kind === 'artifact') return `howlness:artifact/${target.id}`;
  if (target.kind === 'pr') return `howlness:pr/${target.host ? `${target.host}/` : ''}${target.repo}/${target.number}`;
  if (target.kind === 'jira') return `howlness:jira/${target.key}`;
  return `howlness:task/${target.change ? `${target.change}/` : ''}${target.id}`;
}

export function isChipTarget(target: InternalTarget | null): target is ChipTarget {
  return !!target && (target.kind === 'pr' || target.kind === 'jira' || target.kind === 'task' || target.kind === 'artifact');
}

/**
 * A target found in an external link: a plain pull request URL or a Jira `/browse/` URL. A pull request link with a
 * fragment or sub-page (`/pull/146#discussion_r1`, `/pull/146/files`) is a link to that comment or view, not to the
 * pull request, so it stays an ordinary link instead of becoming a chip that names the wrong thing.
 */
export function targetOfUrl(url: string): ChipTarget | null {
  const pr = /^https?:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/\d+\/?(\?[^#]*)?$/i.test(url.trim()) ? parsePrRef(url) : null;
  if (pr) return pr;
  const jira = parseJiraUrl(url);
  return jira ? { kind: 'jira', key: jira.key } : null;
}

function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function defaultLabel(target: ChipTarget, ctx: ChipContext = NO_CHIPS): string {
  if (target.kind === 'artifact') return `artifact ${target.id}`;
  if (target.kind === 'pr') return `${target.repo}#${target.number}`;
  if (target.kind === 'jira') return target.key;
  void ctx;
  return `task ${target.id}`;
}

/** The pill. Its data attributes are everything the hover card needs; `title` is the agent's own words, if any. */
export function chipHtml(target: ChipTarget, labelHtml: string, ctx: ChipContext, title?: string | null): string {
  const resolved = target.kind === 'task' && !target.change ? { ...target, change: ctx.change } : target;
  const attrs: Record<string, string | number | null | undefined> = { 'data-ref': resolved.kind };
  if (resolved.kind === 'artifact') Object.assign(attrs, { 'data-artifact': resolved.id });
  if (resolved.kind === 'pr') Object.assign(attrs, { 'data-host': resolved.host, 'data-repo': resolved.repo, 'data-number': resolved.number });
  if (resolved.kind === 'jira') Object.assign(attrs, { 'data-key': resolved.key, 'data-url': jiraUrl(resolved.key, ctx) });
  if (resolved.kind === 'task') Object.assign(attrs, { 'data-change': resolved.change, 'data-task': resolved.id });
  if (title?.trim()) attrs['data-ref-title'] = title.trim();
  const data = Object.entries(attrs)
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(([key, value]) => ` ${key}="${esc(String(value))}"`)
    .join('');
  return `<a href="#" class="hl-ilink hl-ref hl-ref-${resolved.kind}" data-hl="${esc(chipHref(resolved))}"${data}><span class="hl-ref-label">${labelHtml}</span></a>`;
}

const SKIP = /(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>|<a\s[\s\S]*?<\/a>|<[^>]+>)/;

/**
 * Chips for what the agent wrote as plain text, so an answer that forgot the link syntax still reads well:
 * `owner/repo#21`, `task 10.3` (when the session has a change) and Jira keys of a project we know about.
 * Text inside links, code and tags is left alone.
 */
export function linkifyText(html: string, ctx: ChipContext): string {
  const prefixes = new Set(learned.prefixes);
  const own = changeJiraKey(ctx.change)?.split('-')[0];
  if (own) prefixes.add(own);
  const keyPattern = prefixes.size ? new RegExp(`(?<![\\w-])((?:${[...prefixes].join('|')})-\\d+)(?![\\w-])`, 'g') : null;
  return html.split(SKIP).map((part, index) => {
    if (index % 2 === 1 || !part) return part;
    let out = part.replace(/(?<![\w/.#-])((?:[\w-]+\.)+[\w-]+\/)?([\w-]+\/[\w.-]+)#(\d+)(?![\w-])/g, (whole, host: string | undefined, repo: string, number: string) => {
      const target: PrTarget = { kind: 'pr', host: host ? host.slice(0, -1).toLowerCase() : null, repo, number: Number(number) };
      return chipHtml(target, esc(whole), ctx);
    });
    if (ctx.change) {
      out = out.replace(/(?<![\w-])([Tt]asks?)\s+(\d+\.\d+)(?!\w|-|\.\d)/g, (whole, _word: string, id: string) => chipHtml({ kind: 'task', change: ctx.change, id }, esc(whole), ctx));
    }
    if (keyPattern) out = out.replace(keyPattern, (key) => chipHtml({ kind: 'jira', key }, esc(key), ctx));
    return out;
  }).join('');
}
