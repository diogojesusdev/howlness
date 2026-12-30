import DOMPurify from 'dompurify';
import { ChatCache } from './chatCache';
import hljs from 'highlight.js/lib/common';
import { Marked } from 'marked';
import { fileCodeHrefOf, fileOfCode, fileOfHref, parseInternalHref, type BareFileResolver, type FileExistsLookup } from './internalLinks';
import { chipContextVersion, chipHtml, defaultLabel, isChipTarget, learnJira, linkifyText, NO_CHIPS, parseJiraUrl, targetOfUrl, type ChipContext } from './chips';

/** The chip context of the render in progress; `marked` renders synchronously, so a module variable is safe. */
let chipContext: ChipContext = NO_CHIPS;
/** The bare-file-name resolver of the render in progress, set the same way (see `renderMarkdown`). */
let fileNameResolver: BareFileResolver | null = null;
/** Whether the inline element being rendered sits inside a link: a link inside a link is not valid HTML. */
let insideLink = false;
/** The existence answers of the render in progress, set the same way as `fileNameResolver`. */
let fileExistsLookup: FileExistsLookup | null = null;
/** Whether the render in progress is an agent reply: external links then carry the link indicator and their URL on hover. */
let agentLinksMode = false;

/** What an image in markdown points at (ADR-0115). */
export type ImageRef = { kind: 'attachment' | 'artifact'; id: string } | { kind: 'path'; path: string };

/** The URL builder of a render; `key` tells two sessions or scopes apart in the cache. */
export interface ImageSources {
  key: string;
  url: (ref: ImageRef) => string | null;
}

let imageSources: ImageSources | null = null;

/** Null for what is not ours to load: a web address (the page's CSP blocks it) or an unknown scheme. */
export function imageRefOf(href: string): ImageRef | null {
  const own = /^howlness:(image|artifact)\/([\w-]+)$/.exec(href);
  if (own) return { kind: own[1] === 'image' ? 'attachment' : 'artifact', id: own[2]! };
  // A drive letter is a path, any other `scheme:` is not; a network path would sign in to its host.
  if (/^(?!file:)[a-z][a-z0-9+.-]+:/i.test(href) || /^[\\/]{2}/.test(href) || href.startsWith('#')) return null;
  try {
    return { kind: 'path', path: decodeURIComponent(href) };
  } catch {
    return { kind: 'path', path: href };
  }
}

/** A file path becomes a link only when the lookup confirms it exists; with no lookup (a bare render) as before. */
function fileKnown(path: string): boolean {
  return !fileExistsLookup || fileExistsLookup.has(path);
}

/**
 * Two parsers: one that highlights code and one that only escapes it. A
 * streaming message re-renders the whole answer every few frames, and running
 * highlight.js over every code block each time costs more than the markdown
 * parse itself; the finished message is rendered with the highlighter.
 */
function createMarked(highlight: boolean, github = false): Marked {
  const instance = new Marked({
    gfm: true,
    breaks: true,
  });
  instance.use({
    renderer: {
      code({ text, lang }: { text: string; lang?: string }) {
        const language = (lang ?? '').trim().split(/\s+/)[0] ?? '';
        if (language === 'mermaid') {
          // A figure around the placeholder, not the placeholder alone: once mermaid has drawn the
          // diagram, Markdown.svelte makes this wrapper the click/keyboard target that opens the
          // zoom and pan viewer. Until then it is just the diagram's source, as code.
          return `<div class="md-mermaid" data-mermaid-block="1"><pre class="hl-mermaid">${escapeHtml(text)}</pre></div>`;
        }
        if (!highlight) {
          return `<pre><code class="hljs language-${escapeAttr(language)}">${escapeHtml(text)}</code></pre>`;
        }
        let body: string;
        try {
          body = language && hljs.getLanguage(language)
            ? hljs.highlight(text, { language }).value
            : hljs.highlightAuto(text).value;
        } catch {
          body = escapeHtml(text);
        }
        return `<pre><code class="hljs language-${escapeAttr(language)}">${body}</code></pre>`;
      },
      codespan({ text }: { text: string }) {
        if (!insideLink && /^https?:\/\/\S+$/i.test(text) && URL.canParse(text)) {
          return `<a href="${escapeAttr(text)}" class="hl-urlcode" target="_blank" rel="noreferrer noopener"><code>${escapeHtml(text)}</code></a>`;
        }
        // A missing file stays plain code: no link, no underline, no hover card.
        const file = insideLink ? null : fileOfCode(text, fileNameResolver ?? undefined);
        if (!file || !fileKnown(file.path)) return false;
        return `<a href="#" class="hl-ilink hl-filecode" data-hl="${escapeAttr(fileCodeHrefOf(file))}"><code>${escapeHtml(text)}</code></a>`;
      },
      link({ href, title, tokens }: { href: string; title?: string | null; tokens: unknown[] }) {
        const wasInside = insideLink;
        insideLink = true;
        const text = this.parser.parseInline(tokens as never);
        insideLink = wasInside;
        const internal = parseInternalHref(href) ?? fileOfHref(href);
        const chip = isChipTarget(internal) ? internal : internal ? null : targetOfUrl(href);
        if (chip) {
          if (chip.kind === 'jira') learnJira(chip.key, { base: parseJiraUrl(href)?.base, title });
          const bare = (tokens as Array<{ raw?: string }>).map((token) => token.raw ?? '').join('').trim() === href.trim();
          return chipHtml(chip, bare ? escapeHtml(defaultLabel(chip)) : text, chipContext, title);
        }
        if (internal?.kind === 'session') {
          // A session reference is drawn as the composer's own chip (state mark, emoji, title) by Markdown.svelte: the
          // label stays inside the placeholder, so a session that is gone (or archived) reads as plain text instead.
          return `<span class="hl-ref-session" data-session-id="${escapeAttr(internal.id)}">${text}</span>`;
        }
        if (internal) {
          // A file that does not exist is not a link: its label stays as the plain text (or code) it was written as.
          if (internal.kind === 'file' && !fileKnown(internal.path)) return text;
          const target = internal.kind === 'file' ? `howlness:file/${encodeURIComponent(internal.path)}${internal.from ? `#L${internal.from}${internal.to ? `-${internal.to}` : ''}` : ''}` : href;
          return `<a href="#" class="hl-ilink" data-hl="${escapeAttr(target)}"${title ? ` title="${escapeAttr(title)}"` : ''}>${text}</a>`;
        }
        const safeHref = /^https?:\/\//i.test(href) || href.startsWith('#') || href.startsWith('mailto:') ? href : '#';
        // An agent reply's own web link is marked as a link (the arrow after its text) and shows its target in the app
        // tooltip on hover; an explicit markdown title stays as it was.
        const agent = agentLinksMode && (/^https?:\/\//i.test(safeHref) || safeHref.startsWith('mailto:'));
        return `<a href="${escapeAttr(safeHref)}" target="_blank" rel="noreferrer noopener"${agent ? ` class="hl-alink" data-tip="${escapeAttr(safeHref)}"` : ''}${title ? ` title="${escapeAttr(title)}"` : ''}>${text}</a>`;
      },
      image({ href, title, text }: { href: string; title?: string | null; text: string }) {
        const alt = escapeAttr(text);
        const tip = title ? ` title="${escapeAttr(title)}"` : '';
        if (/^data:image\//i.test(href)) return `<img src="${escapeAttr(href)}" alt="${alt}"${tip}>`;
        // A web picture cannot load here: its words stay, as a link to it.
        if (/^https?:\/\//i.test(href)) return `<a href="${escapeAttr(href)}" target="_blank" rel="noreferrer noopener"${tip}>${escapeHtml(text || href)}</a>`;
        const ref = imageRefOf(href);
        const src = ref && imageSources?.url(ref);
        if (!src) return `<span class="hl-img-alt">${escapeHtml(text || href)}</span>`;
        return `<img class="hl-img" src="${escapeAttr(src)}" alt="${alt}"${tip}>`;
      },
      html({ text }: { text: string }) {
        return github ? githubHtml(text) : escapeHtml(text);
      },
    },
  });
  return instance;
}

const marked = createMarked(true);
const streamingMarked = createMarked(false);
const githubMarked = createMarked(true, true);

/**
 * Raw HTML in a GitHub comment or description (bots write tables of `<picture>` badges, `<details>` blocks and links).
 * Kept as HTML, sanitised afterwards, except what cannot render here: the page's CSP blocks remote images, so an image
 * becomes its alt text, and `<picture>`/`<source>` wrappers go. Links open outside the app, like markdown links.
 */
export function githubHtml(text: string): string {
  return text
    .replace(/<!--[\s\S]*?(-->|$)/g, '')
    .replace(/<\/?(picture|source)\b[^>]*>/gi, '')
    .replace(/<img\b[^>]*>/gi, (tag) => {
      const alt = /\balt\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag);
      return `<span class="hl-img-alt">${escapeHtml(alt?.[2] ?? alt?.[3] ?? '')}</span>`;
    })
    .replace(/<a\b(?![^>]*\btarget=)([^>]*)>/gi, '<a$1 target="_blank" rel="noreferrer noopener">');
}

/** Session-history tables scroll sideways inside their own box, so a wide one never widens the thread. */
function wrapTables(html: string): string {
  return html.replace(/<table(\s[^>]*)?>/g, (open) => `<div class="md-table-wrap">${open}`).replace(/<\/table>/g, '</table></div>');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/'/g, '&#39;').replace(/\n/g, '&#10;');
}

/**
 * Recently rendered messages, by the exact inputs of the render. A row is drawn again for reasons that have nothing to
 * do with its text — the density changes, a group folds, the reader comes back to the session — and the parse with its
 * syntax highlighting is the expensive half of drawing one message. A read marks an entry as recent, so a long thread
 * keeps the messages the reader is actually looking at. Only finished messages are kept: a streaming answer is new text
 * at every frame, and letting those through would push the settled ones out.
 *
 * The limit holds a whole long thread's worth of bodies (the worst session here has 150), so switching density does not
 * evict the half it is about to draw again; very large bodies are left to be re-rendered rather than hold megabytes.
 */
const renderedCache = new ChatCache<string>(400);
const CACHED_HTML_LIMIT = 16_000;

/**
 * Markdown → sanitised HTML, with mermaid blocks left as placeholders and references turned into chips. `github` is
 * for text written on GitHub (comments, descriptions): its raw HTML renders, sanitised, instead of showing as source.
 * `fileNames` is the workspace's file names, so an inline `PromptEditor.svelte` becomes the link to the one file of
 * that name. `fileExists` decides whether a file reference is clickable at all: a path it does not confirm stays plain
 * code or text. `wrapTables` wraps each table in its own scroller, for the session history only (the chat thread styles
 * it; other surfaces keep the plain table). `agentLinks` marks external links in an agent reply (class `hl-alink` and the
 * full target in `data-tip`) so only agent replies draw the link indicator and hover URL. The render stays synchronous,
 * and the keys (scope, answers, wrap mode and agent links included) make the cache tell two indexes, two answer sets,
 * two table forms and agent replies apart.
 */
export function renderMarkdown(
  text: string,
  options: { highlight?: boolean; chips?: ChipContext; github?: boolean; fileNames?: { key: string; resolve: BareFileResolver }; fileExists?: FileExistsLookup; wrapTables?: boolean; agentLinks?: boolean; images?: ImageSources } = {},
): string {
  if (!text) return '';
  const parser = options.highlight === false ? streamingMarked : options.github ? githubMarked : marked;
  const chips = options.chips ?? NO_CHIPS;
  // The chips decide the HTML (a reference becomes a chip with its own label), so they are part of the key; so are the
  // file names, which decide whether an inline code is a link and where it points, the existence answers, which
  // decide whether a file reference is a link at all, the wrap mode, which decides whether a table gets its scroller,
  // and the agent-links option, which decides whether an external link carries the indicator and its URL tip.
  const key = `${options.highlight === false ? 'plain' : options.github ? 'github' : 'rich'}${options.agentLinks ? ':agent' : ''}\u0000${options.wrapTables ? 'wrap' : ''}\u0000${chipContextVersion()}\u0000${chips.change ?? ''}\u0000${chips.jiraBase ?? ''}\u0000${options.fileNames?.key ?? ''}\u0000${options.fileExists?.key ?? ''}\u0000${options.images?.key ?? ''}\u0000${text}`;
  const cached = options.highlight === false ? undefined : renderedCache.get(key);
  if (cached !== undefined) return cached;
  chipContext = chips;
  fileNameResolver = options.fileNames?.resolve ?? null;
  fileExistsLookup = options.fileExists ?? null;
  agentLinksMode = options.agentLinks === true;
  imageSources = options.images ?? null;
  let html: string;
  try {
    html = linkifyText(parser.parse(text) as string, chipContext);
    if (options.wrapTables) html = wrapTables(html);
  } catch {
    html = `<p>${escapeHtml(text)}</p>`;
  }
  chipContext = NO_CHIPS;
  fileNameResolver = null;
  fileExistsLookup = null;
  agentLinksMode = false;
  imageSources = null;
  const rendered = DOMPurify.sanitize(html, {
    ADD_ATTR: ['target', 'rel', 'data-mermaid'],
    ALLOW_DATA_ATTR: true,
    ...(options.github ? { FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'img', 'video', 'audio'], FORBID_ATTR: ['style'] } : {}),
  });
  if (options.highlight !== false && rendered.length <= CACHED_HTML_LIMIT) renderedCache.set(key, rendered);
  return rendered;
}

export function escapeText(text: string): string {
  return escapeHtml(text);
}
