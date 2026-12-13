import DOMPurify from 'dompurify';
import { ChatCache } from './chatCache';
import hljs from 'highlight.js/lib/common';
import { Marked } from 'marked';
import { fileCodeHref, parseInternalHref } from './internalLinks';
import { chipContextVersion, chipHtml, defaultLabel, isChipTarget, learnJira, linkifyText, NO_CHIPS, parseJiraUrl, targetOfUrl, type ChipContext } from './chips';

/** The chip context of the render in progress; `marked` renders synchronously, so a module variable is safe. */
let chipContext: ChipContext = NO_CHIPS;
/** Whether the inline element being rendered sits inside a link: a link inside a link is not valid HTML. */
let insideLink = false;

/**
 * Two parsers: one that highlights code and one that only escapes it. A
 * streaming message re-renders the whole answer every few frames, and running
 * highlight.js over every code block each time costs more than the markdown
 * parse itself; the finished message is rendered with the highlighter.
 */
function createMarked(highlight: boolean): Marked {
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
        const href = insideLink ? null : fileCodeHref(text);
        if (!href) return false;
        return `<a href="#" class="hl-ilink hl-filecode" data-hl="${escapeAttr(href)}"><code>${escapeHtml(text)}</code></a>`;
      },
      link({ href, title, tokens }: { href: string; title?: string | null; tokens: unknown[] }) {
        const wasInside = insideLink;
        insideLink = true;
        const text = this.parser.parseInline(tokens as never);
        insideLink = wasInside;
        const internal = parseInternalHref(href);
        const chip = isChipTarget(internal) ? internal : internal ? null : targetOfUrl(href);
        if (chip) {
          if (chip.kind === 'jira') learnJira(chip.key, { base: parseJiraUrl(href)?.base, title });
          const bare = (tokens as Array<{ raw?: string }>).map((token) => token.raw ?? '').join('').trim() === href.trim();
          return chipHtml(chip, bare ? escapeHtml(defaultLabel(chip)) : text, chipContext, title);
        }
        if (internal) return `<a href="#" class="hl-ilink" data-hl="${escapeAttr(href)}"${title ? ` title="${escapeAttr(title)}"` : ''}>${text}</a>`;
        const safeHref = /^https?:\/\//i.test(href) || href.startsWith('#') || href.startsWith('mailto:') ? href : '#';
        return `<a href="${escapeAttr(safeHref)}" target="_blank" rel="noreferrer noopener"${title ? ` title="${escapeAttr(title)}"` : ''}>${text}</a>`;
      },
      html({ text }: { text: string }) {
        return escapeHtml(text);
      },
    },
  });
  return instance;
}

const marked = createMarked(true);
const streamingMarked = createMarked(false);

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

/** Markdown → sanitised HTML, with mermaid blocks left as placeholders and references turned into chips. */
export function renderMarkdown(text: string, options: { highlight?: boolean; chips?: ChipContext } = {}): string {
  if (!text) return '';
  const parser = options.highlight === false ? streamingMarked : marked;
  const chips = options.chips ?? NO_CHIPS;
  // The chips decide the HTML (a reference becomes a chip with its own label), so they are part of the key.
  const key = `${options.highlight === false ? 'plain' : 'rich'}\u0000${chipContextVersion()}\u0000${chips.change ?? ''}\u0000${chips.jiraBase ?? ''}\u0000${text}`;
  const cached = options.highlight === false ? undefined : renderedCache.get(key);
  if (cached !== undefined) return cached;
  chipContext = chips;
  let html: string;
  try {
    html = linkifyText(parser.parse(text) as string, chipContext);
  } catch {
    html = `<p>${escapeHtml(text)}</p>`;
  }
  chipContext = NO_CHIPS;
  const rendered = DOMPurify.sanitize(html, {
    ADD_ATTR: ['target', 'rel', 'data-mermaid'],
    ALLOW_DATA_ATTR: true,
  });
  if (options.highlight !== false && rendered.length <= CACHED_HTML_LIMIT) renderedCache.set(key, rendered);
  return rendered;
}

export function escapeText(text: string): string {
  return escapeHtml(text);
}
