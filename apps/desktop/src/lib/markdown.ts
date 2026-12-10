import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import { Marked } from 'marked';
import { parseInternalHref } from './internalLinks';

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
          return `<pre class="hl-mermaid" data-mermaid-block="1">${escapeHtml(text)}</pre>`;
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
        if (parseInternalHref(href)) return `<a href="#" class="hl-ilink" data-hl="${escapeAttr(href)}"${title ? ` title="${escapeAttr(title)}"` : ''}>${text}</a>`;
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

/** Markdown → sanitised HTML, with mermaid blocks left as placeholders. */
export function renderMarkdown(text: string, options: { highlight?: boolean } = {}): string {
  if (!text) return '';
  const parser = options.highlight === false ? streamingMarked : marked;
  let html: string;
  try {
    html = parser.parse(text) as string;
  } catch {
    html = `<p>${escapeHtml(text)}</p>`;
  }
  return DOMPurify.sanitize(html, {
    ADD_ATTR: ['target', 'rel', 'data-mermaid'],
    ALLOW_DATA_ATTR: true,
  });
}

export function escapeText(text: string): string {
  return escapeHtml(text);
}
