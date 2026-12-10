<script lang="ts">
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
  class?: string;
} = $props();

let gutter = $state<HTMLDivElement | null>(null);
const lines = $derived(lineCount(value));

$effect(() => {
  if (autofocus && element) element.focus();
});

function syncScroll(): void {
  if (gutter && element) gutter.scrollTop = element.scrollTop;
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
    node.setSelectionRange(edit.start, edit.end);
    syncScroll();
  }
}
</script>

<div class={`ce ${extra}`} class:readonly>
  <div class="ce-gutter" bind:this={gutter} aria-hidden="true">
    {#each { length: lines } as _, index (index)}<div>{index + 1}</div>{/each}
  </div>
  <textarea bind:this={element} bind:value class="ce-text" aria-label={label} spellcheck="false" autocomplete="off" wrap="off" {readonly}
    onkeydown={onKeydown} onscroll={syncScroll} onselect={() => onselect?.()} onmouseup={() => onselect?.()} onkeyup={() => onselect?.()}></textarea>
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
  .ce-text {
    flex: 1; min-width: 0; margin: 0; padding: 8px 10px; resize: none; border: 0; outline: none; background: transparent;
    color: var(--text); font: inherit; white-space: pre; overflow: auto; tab-size: 2;
  }
  .ce-text:focus { outline: none; box-shadow: none; background: transparent; }
  .ce.readonly .ce-text { color: var(--muted); }
</style>
