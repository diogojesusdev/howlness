<script module lang="ts">
let lastPressed: HTMLElement | null = null;
let active: { root: HTMLElement; close: () => void } | null = null;
</script>

<script lang="ts">
import { tick, untrack } from 'svelte';
import { clearHighlights, openAncestors, paintHighlights, textRanges } from '../findDom';
import { occurrences, stepIndex } from '../sessionFind';
import type { FileFindOptions } from '../fileFind.svelte';
import FindBar from './FindBar.svelte';

let { root, key, content, onopen }: FileFindOptions & { root: HTMLElement } = $props();
let open = $state(false);
let query = $state('');
let index = $state(-1);
let input = $state<HTMLInputElement | null | undefined>();
let revision = $state(0);
let ranges = $state.raw<Range[]>([]);
let starts = $state.raw<number[]>([]);
let textarea = $state.raw<HTMLTextAreaElement | null>(null);
let position = $state({ top: 0, right: 0, width: 0 });
let previousQuery = '';
let returnFocus: HTMLElement | null = null;
const total = $derived(textarea ? starts.length : ranges.length);
const SKIP = 'button, input, textarea, script, style, [data-find-skip], [aria-hidden="true"], .os-doc-head, .av-head, .notes-head, .hl-modal-head, .os-detail-head, .os-delta-summary, .res-path, .ce-gutter, .ce-layer, .fd-num, .fd-sign, .fs-n, .fs-more';

function documentRoot(): HTMLElement {
  return content ? root.querySelector<HTMLElement>(content) ?? root : root;
}

function place() {
  const rect = root.getBoundingClientRect();
  const width = Math.min(Math.max(rect.width - 16, 320), window.innerWidth - 16);
  const right = Math.min(Math.max(8, window.innerWidth - rect.right + 8), window.innerWidth - width - 8);
  position = { top: Math.min(Math.max(8, rect.top + 8), window.innerHeight - 64), right, width };
}

function refresh() {
  const node = documentRoot();
  textarea = node instanceof HTMLTextAreaElement ? node : node.querySelector<HTMLTextAreaElement>('textarea');
  starts = textarea ? occurrences(textarea.value, query.trim()) : [];
  ranges = textarea ? [] : textRanges(node, query, SKIP);
  index = total ? Math.max(0, Math.min(index, total - 1)) : -1;
}

function reveal() {
  const current = ranges[index] ?? null;
  paintHighlights(ranges, current, 'hl-file-find');
  if (textarea && index >= 0) {
    const node = textarea;
    const start = starts[index]!;
    node.setSelectionRange(start, start + query.trim().length);
    const style = getComputedStyle(node);
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.55;
    const before = node.value.slice(0, start);
    node.scrollTop = Math.max(0, (before.split('\n').length - 1) * lineHeight - node.clientHeight / 2);
    const context = document.createElement('canvas').getContext('2d');
    if (context) {
      context.font = style.font;
      node.scrollLeft = Math.max(0, context.measureText(before.slice(before.lastIndexOf('\n') + 1)).width - node.clientWidth / 2);
    }
    node.dispatchEvent(new Event('scroll'));
  } else if (current) {
    openAncestors(current.startContainer);
    current.startContainer.parentElement?.scrollIntoView({ block: 'center', inline: 'nearest' });
  }
  place();
}

function close(restoreFocus = true) {
  open = false;
  index = -1;
  if (active?.root === root) {
    active = null;
    clearHighlights('hl-file-find');
  }
  if (restoreFocus && returnFocus?.isConnected && root.contains(returnFocus)) returnFocus.focus({ preventScroll: true });
}

async function show() {
  if (!open) returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (active?.root !== root) active?.close();
  active = { root, close: () => close(false) };
  onopen?.();
  open = true;
  place();
  await tick();
  untrack(refresh);
  untrack(reveal);
  input?.focus();
  input?.select();
}

function step(direction: 1 | -1) {
  index = stepIndex(index, direction, total);
  reveal();
}

$effect(() => {
  void key;
  untrack(() => { close(false); query = ''; });
});

$effect(() => {
  void query;
  void revision;
  if (!open) return;
  if (query !== previousQuery) {
    previousQuery = query;
    index = -1;
  }
  untrack(refresh);
  untrack(reveal);
});

$effect(() => {
  const node = root;
  const pointer = (event: PointerEvent) => {
    lastPressed = (event.target as Element | null)?.closest<HTMLElement>('[data-file-find]') ?? null;
  };
  const keyboard = (event: KeyboardEvent) => {
    if (event.defaultPrevented || node.getClientRects().length === 0) return;
    const target = event.target instanceof Element ? event.target : null;
    const nearest = target?.closest('[data-file-find]');
    const modal = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"][data-file-find]')]
      .filter((dialog) => dialog.getClientRects().length > 0).at(-1);
    if (modal && !modal.contains(node)) return;
    const emptyFocus = !target || target === document.body || target === document.documentElement;
    const owns = nearest === node || (emptyFocus && lastPressed === node)
      || (modal === node && (!nearest || !modal.contains(nearest)));
    const isFind = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f';
    if (isFind && owns) {
      event.preventDefault();
      event.stopPropagation();
      void show();
    } else if (open && active?.root === node && (owns || input === target) && (event.key === 'Escape' || event.key === 'F3')) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') close();
      else step(event.shiftKey ? -1 : 1);
    }
  };
  const changed = new MutationObserver((changes) => {
    if (open && changes.some((change) => !(change.target instanceof Element ? change.target : change.target.parentElement)?.closest('[data-find-skip]'))) revision += 1;
  });
  changed.observe(node, { childList: true, characterData: true, subtree: true });
  const edited = (event: Event) => {
    if (open && !(event.target instanceof Element && event.target.closest('[data-find-skip]'))) revision += 1;
  };
  node.addEventListener('input', edited);
  document.addEventListener('pointerdown', pointer, true);
  document.addEventListener('keydown', keyboard, true);
  const reposition = () => { if (open) place(); };
  window.addEventListener('resize', reposition);
  document.addEventListener('scroll', reposition, true);
  return () => {
    close(false);
    changed.disconnect();
    node.removeEventListener('input', edited);
    document.removeEventListener('pointerdown', pointer, true);
    document.removeEventListener('keydown', keyboard, true);
    window.removeEventListener('resize', reposition);
    document.removeEventListener('scroll', reposition, true);
    if (lastPressed === node) lastPressed = null;
  };
});
</script>

{#if open}
  <div class="file-find" data-find-skip style={`top:${position.top}px;right:${position.right}px;max-width:${position.width}px`}>
    <FindBar label="Find in file" bind:query bind:el={input} {index} {total} onstep={step} onclose={() => close()} />
  </div>
{/if}

<style>
  .file-find { position: fixed; z-index: 1000; }
  .file-find :global(.hl-find) { position: static; max-width: 100%; box-sizing: border-box; }
  .file-find :global(.hl-find-input) { min-width: 40px; width: 200px; flex: 1; }
</style>
