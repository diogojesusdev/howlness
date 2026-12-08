/**
 * How expensive is re-rendering a streaming answer? Runs the same `marked` +
 * `highlight.js` code path Markdown.svelte uses, at two cadences:
 *
 *   every token, highlighting   (what the component used to do)
 *   12 per second, no highlight (what ChatView does now while streaming)
 *
 * Real providers stream ~50 tokens/s; the naive path is sampled (every Nth
 * token) and scaled, because rendering a 16 KB answer per token takes minutes.
 *
 *   node scripts/perf-markdown.mjs
 */
import hljs from 'highlight.js/lib/common';
import { Marked } from 'marked';

const escapeHtml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function createMarked(highlight) {
  const instance = new Marked({ gfm: true, breaks: true });
  instance.use({
    renderer: {
      code({ text, lang }) {
        const language = (lang ?? '').trim().split(/\s+/)[0] ?? '';
        if (!highlight) return `<pre><code>${escapeHtml(text)}</code></pre>`;
        try {
          return language && hljs.getLanguage(language)
            ? `<pre><code>${hljs.highlight(text, { language }).value}</code></pre>`
            : `<pre><code>${hljs.highlightAuto(text).value}</code></pre>`;
        } catch {
          return `<pre><code>${escapeHtml(text)}</code></pre>`;
        }
      },
    },
  });
  return instance;
}

const highlighted = createMarked(true);
const plain = createMarked(false);

const block = `## Section\n\nSome prose with **bold**, \`inline code\` and a [link](https://example.com).\n\n\`\`\`ts\nexport function handler(input: string) {\n  if (!input) return 'empty';\n  return input.trim();\n}\n\`\`\`\n\n- item one\n- item two\n\n`;
const reply = (length) => {
  let text = '';
  while (text.length < length) text += block;
  return text.slice(0, length);
};

const TOKENS_PER_SECOND = 50;
const CHARS_PER_TOKEN = 6;
const RENDERS_PER_SECOND = 12;
console.log('size    stream   every token (hljs)   12/s (no highlight)   saved   final render');
for (const size of [1000, 4000, 16000]) {
  const text = reply(size);
  const render = (parser, length) => {
    const started = performance.now();
    parser.parse(text.slice(0, length));
    return performance.now() - started;
  };

  const tokens = Math.ceil(text.length / CHARS_PER_TOKEN);
  const streamSeconds = tokens / TOKENS_PER_SECOND;

  // every token, sampled
  const stride = size > 8000 ? 40 : size > 2000 ? 10 : 2;
  let sampled = 0;
  let samples = 0;
  for (let token = stride; token <= tokens; token += stride) {
    sampled += render(highlighted, Math.min(text.length, token * CHARS_PER_TOKEN));
    samples += 1;
  }
  const naiveSeconds = (sampled * (tokens / samples)) / 1000;

  // 12 renders a second, escaped code
  const renders = Math.max(1, Math.round(streamSeconds * RENDERS_PER_SECOND));
  let throttled = 0;
  for (let index = 0; index < renders; index += 1) {
    const token = Math.ceil(((index + 1) / renders) * tokens);
    throttled += render(plain, Math.min(text.length, token * CHARS_PER_TOKEN));
  }

  const finalMs = (() => {
    const started = performance.now();
    highlighted.parse(text);
    return performance.now() - started;
  })();

  console.log(
    `${String(size).padStart(6)}  ${streamSeconds.toFixed(0).padStart(5)}s  ${naiveSeconds.toFixed(1).padStart(15)}s  `
    + `${(throttled / 1000).toFixed(1).padStart(19)}s  ${(100 - (throttled / 1000 / naiveSeconds) * 100).toFixed(0).padStart(5)}%  `
    + `${finalMs.toFixed(0).padStart(9)}ms`,
  );
}
