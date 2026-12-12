import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import { Marked } from 'marked';
import { parseInternalHref } from './internalLinks';
import { chipHtml, defaultLabel, isChipTarget, learnJira, linkifyText, NO_CHIPS, parseJiraUrl, targetOfUrl, type ChipContext } from './chips';

/** The chip context of the render in progress; `marked` renders synchronously, so a module variable is safe. */
let chipContext: ChipContext = NO_CHIPS;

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
      link({ href, title, tokens }: { href: string; title?: string | null; tokens: unknown[] }) {
        const text = this.parser.parseInline(tokens as never);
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

/** Markdown → sanitised HTML, with mermaid blocks left as placeholders and references turned into chips. */
export function renderMarkdown(text: string, options: { highlight?: boolean; chips?: ChipContext } = {}): string {
  if (!text) return '';
  const parser = options.highlight === false ? streamingMarked : marked;
  chipContext = options.chips ?? NO_CHIPS;
  let html: string;
  try {
    html = linkifyText(parser.parse(text) as string, chipContext);
  } catch {
    html = `<p>${escapeHtml(text)}</p>`;
  }
  chipContext = NO_CHIPS;
  return DOMPurify.sanitize(html, {
    ADD_ATTR: ['target', 'rel', 'data-mermaid'],
    ALLOW_DATA_ATTR: true,
  });
}

export function escapeText(text: string): string {
  return escapeHtml(text);
}
