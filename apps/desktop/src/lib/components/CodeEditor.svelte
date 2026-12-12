<script lang="ts">
import hljs from 'highlight.js/lib/common';
import { indent, lineCount } from '../editing';

/**
 * The app's plain text editor: a monospace text area with a line-number gutter, no wrapping, Tab / Shift+Tab to
 * indent, Ctrl+S to save and Escape to cancel. Deliberately a textarea and not a code-editor library: it edits any
 * text the same way, costs nothing to load, and the browser's own undo, selection and spell-check-off just work.
 */
let {
  value = $bindable(''),
  label,
  element = $bindable(null),
  readonly = false,
  autofocus = false,
  onsave,
  oncancel,
  onselect,
  oninput,
  lang = null,
  class: extra = '',
}: {
  value?: string;
  /** Accessible name of the text area, e.g. "Edit REPORT.md". */
  label: string;
  /** The text area itself, for callers that read its selection. */
  element?: HTMLTextAreaElement | null;
  readonly?: boolean;
  autofocus?: boolean;
  onsave?: () => void;
  oncancel?: () => void;
  /** The selection may have changed (mouse up, key up, select). */
  onselect?: () => void;
  /** The text changed by typing. */
  oninput?: (value: string) => void;
  /** highlight.js language: the text is coloured behind the caret. */
  lang?: string | null;
  class?: string;
} = $props();

let gutter = $state<HTMLDivElement | null>(null);
/** How far the text area is scrolled: the coloured copy is moved by exactly that, so it can never drift from the caret. */
let scroll = $state({ left: 0, top: 0 });
const HIGHLIGHT_MAX = 300_000;
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** The coloured copy of the text. A trailing newline keeps the last empty line the same height as in the text area. */
const html = $derived.by(() => {
  if (!lang || value.length > HIGHLIGHT_MAX || !hljs.getLanguage(lang)) return null;
  try { return `${hljs.highlight(value, { language: lang, ignoreIllegals: true }).value}\n`; } catch { return `${escape(value)}\n`; }
});
const lines = $derived(lineCount(value));

$effect(() => {
  if (autofocus && element) element.focus();
});

function syncScroll(): void {
  if (gutter && element) gutter.scrollTop = element.scrollTop;
  if (element) scroll = { left: element.scrollLeft, top: element.scrollTop };
}

function onKeydown(event: KeyboardEvent): void {
  const node = event.currentTarget as HTMLTextAreaElement;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    onsave?.();
    return;
  }
  if (event.key === 'Escape' && oncancel) {
    event.preventDefault();
    event.stopPropagation();
    oncancel();
    return;
  }
  if (event.key === 'Tab' && !readonly && !event.ctrlKey && !event.altKey && !event.metaKey) {
    event.preventDefault();
    const edit = indent(node.value, node.selectionStart, node.selectionEnd, event.shiftKey);
    // Through the browser's editing command when it has one, so Ctrl+Z undoes the indent like any typing.
    node.setSelectionRange(0, node.value.length);
    const kept = typeof document.execCommand === 'function' && document.execCommand('insertText', false, edit.value);
    if (!kept) node.value = edit.value;
    value = node.value;
    oninput?.(value);
    node.setSelectionRange(edit.start, edit.end);
    syncScroll();
  }
}
</script>

<div class={`ce ${extra}`} class:readonly>
  <div class="ce-gutter" bind:this={gutter} aria-hidden="true">
    {#each { length: lines } as _, index (index)}<div>{index + 1}</div>{/each}
  </div>
  <div class="ce-body">
    {#if html !== null}<div class="ce-layer" aria-hidden="true"><pre class="ce-inner hljs" style={`transform:translate(${-scroll.left}px, ${-scroll.top}px)`}>{@html html}</pre></div>{/if}
  <textarea bind:this={element} bind:value class="ce-text" class:colored={html !== null} oninput={() => oninput?.(value)} aria-label={label} spellcheck="false" autocomplete="off" wrap="off" {readonly}
    onkeydown={onKeydown} onscroll={syncScroll} onselect={() => onselect?.()} onmouseup={() => onselect?.()} onkeyup={() => onselect?.()}></textarea>
  </div>
</div>

<style>
  .ce {
    display: flex; min-height: 0; flex: 1; border: 1px solid var(--border); background: #17140f;
    font: 12.5px/1.55 var(--mono);
  }
  .ce:focus-within { border-color: var(--primary); }
  .ce-gutter {
    flex: none; min-width: 38px; padding: 8px 8px 8px 6px; overflow: hidden; text-align: right; user-select: none;
    color: var(--faint); border-right: 1px solid var(--border); background: rgba(0, 0, 0, 0.18);
  }
  .ce-body { position: relative; flex: 1; min-width: 0; display: flex; }
  .ce-body { min-height: 0; }
  .ce-layer { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
  .ce-inner {
    display: block; margin: 0; padding: 8px 10px; width: max-content; min-width: 100%; box-sizing: border-box; background: transparent;
    font: inherit; white-space: pre; tab-size: 2; color: var(--text); will-change: transform;
  }
  .ce-inner :global(.hljs-keyword), .ce-inner :global(.hljs-built_in), .ce-inner :global(.hljs-literal), .ce-inner :global(.hljs-selector-tag) { color: #d19a66; }
  .ce-inner :global(.hljs-string), .ce-inner :global(.hljs-attr-string), .ce-inner :global(.hljs-regexp) { color: #98c379; }
  .ce-inner :global(.hljs-number), .ce-inner :global(.hljs-symbol), .ce-inner :global(.hljs-bullet) { color: #e5c07b; }
  .ce-inner :global(.hljs-comment), .ce-inner :global(.hljs-quote) { color: #7f7a70; font-style: italic; }
  .ce-inner :global(.hljs-title), .ce-inner :global(.hljs-name), .ce-inner :global(.hljs-section), .ce-inner :global(.hljs-attr), .ce-inner :global(.hljs-attribute), .ce-inner :global(.hljs-property) { color: #61afef; }
  .ce-inner :global(.hljs-type), .ce-inner :global(.hljs-class), .ce-inner :global(.hljs-variable), .ce-inner :global(.hljs-template-variable), .ce-inner :global(.hljs-meta) { color: #c678dd; }
  .ce-inner :global(.hljs-tag), .ce-inner :global(.hljs-selector-class), .ce-inner :global(.hljs-selector-id) { color: #e06c75; }
  .ce-text {
    position: relative; flex: 1; min-width: 0; margin: 0; padding: 8px 10px; resize: none; border: 0; outline: none; background: transparent;
    color: var(--text); font: inherit; white-space: pre; overflow: auto; tab-size: 2;
  }
  .ce-text.colored { color: transparent; caret-color: var(--text); }
  .ce-text.colored::selection { background: rgba(120, 160, 255, .35); color: transparent; }
  .ce-text:focus { outline: none; box-shadow: none; background: transparent; }
  .ce.readonly .ce-text { color: var(--muted); }
</style>
