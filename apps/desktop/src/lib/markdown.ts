import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import { Marked } from 'marked';

const marked = new Marked({
  gfm: true,
  breaks: true,
});

marked.use({
  renderer: {
    code({ text, lang }: { text: string; lang?: string }) {
      const language = (lang ?? '').trim().split(/\s+/)[0] ?? '';
      if (language === 'mermaid') {
        return `<pre class="hl-mermaid" data-mermaid-block="1">${escapeHtml(text)}</pre>`;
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
      const safeHref = /^https?:\/\//i.test(href) || href.startsWith('#') || href.startsWith('mailto:') ? href : '#';
      return `<a href="${escapeAttr(safeHref)}" target="_blank" rel="noreferrer noopener"${title ? ` title="${escapeAttr(title)}"` : ''}>${text}</a>`;
    },
    html({ text }: { text: string }) {
      return escapeHtml(text);
    },
  },
});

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
export function renderMarkdown(text: string): string {
  if (!text) return '';
  let html: string;
  try {
    html = marked.parse(text) as string;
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
