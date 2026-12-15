<script lang="ts">
/**
 * The app's one tooltip: the small solid label the workspace tabs showed on hover, now for every element that has a
 * `title` (or a `data-tip`). One listener for the whole page, so no component asks for it: a native tooltip would
 * show beside it, so the `title` is lifted off the element while the pointer is on it and put back afterwards.
 * Elements that already carry their own label keep it: `data-label` on a scope tab counts as its tip.
 */
import { onMount } from 'svelte';

const DELAY_MS = 350;
/** A plain element, not reactive state: a focused node being removed fires `focusout` in the middle of Svelte's teardown. */
let tip: HTMLElement | null = null;

let current: HTMLElement | null = null;
let lifted: { el: HTMLElement; title: string } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function tipOf(start: EventTarget | null): HTMLElement | null {
  const el = start instanceof Element ? start.closest<HTMLElement>('[title], [data-tip], .hz-tab[data-label]') : null;
  if (!el) return null;
  return el.getAttribute('title') || el.dataset.tip || el.dataset.label ? el : null;
}

function restore(): void {
  if (!lifted) return;
  // A component that set a new title while it was lifted wins over the one it replaced.
  if (!lifted.el.hasAttribute('title')) lifted.el.setAttribute('title', lifted.title);
  lifted = null;
}

function hide(): void {
  clearTimeout(timer);
  if (tip) tip.style.display = 'none';
  current = null;
  restore();
}

function place(el: HTMLElement): void {
  if (!tip) return;
  const box = el.getBoundingClientRect();
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;
  const room = 8;
  let left = box.left + box.width / 2 - width / 2;
  left = Math.max(room, Math.min(left, window.innerWidth - width - room));
  let top = box.bottom + 6;
  if (top + height > window.innerHeight - room) top = Math.max(room, box.top - height - 6);
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
  tip.style.visibility = 'visible';
}

function enter(event: Event): void {
  const el = tipOf(event.target);
  if (el === current) return;
  hide();
  if (!el) return;
  current = el;
  const title = el.getAttribute('title');
  if (title) {
    lifted = { el, title };
    el.removeAttribute('title');
  }
  const words = title || el.dataset.tip || el.dataset.label || '';
  timer = setTimeout(() => {
    if (current !== el || !el.isConnected) return;
    if (!tip) return;
    tip.textContent = words;
    tip.style.cssText = 'left:0;top:0;visibility:hidden';
    tip.style.display = 'block';
    // Measure once it is in the page, then put it where it belongs.
    requestAnimationFrame(() => { if (current === el) place(el); });
  }, DELAY_MS);
}

function leave(event: Event): void {
  const related = (event as MouseEvent).relatedTarget;
  if (current && related instanceof Node && current.contains(related)) return;
  hide();
}

onMount(() => {
  tip = document.createElement('div');
  tip.className = 'hl-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.style.display = 'none';
  document.body.appendChild(tip);
  const opts = { capture: true } as const;
  document.addEventListener('mouseover', enter, opts);
  document.addEventListener('focusin', enter, opts);
  document.addEventListener('mouseout', leave, opts);
  document.addEventListener('focusout', hide, opts);
  document.addEventListener('mousedown', hide, opts);
  document.addEventListener('keydown', hide, opts);
  document.addEventListener('scroll', hide, opts);
  window.addEventListener('blur', hide);
  return () => {
    hide();
    tip?.remove();
    tip = null;
    document.removeEventListener('mouseover', enter, opts);
    document.removeEventListener('focusin', enter, opts);
    document.removeEventListener('mouseout', leave, opts);
    document.removeEventListener('focusout', hide, opts);
    document.removeEventListener('mousedown', hide, opts);
    document.removeEventListener('keydown', hide, opts);
    document.removeEventListener('scroll', hide, opts);
    window.removeEventListener('blur', hide);
  };
});
</script>

<style>
  :global(.hl-tooltip) {
    position: fixed; z-index: 1000; max-width: min(340px, calc(100vw - 16px)); padding: 3px 8px;
    font-size: 11.5px; line-height: 1.4; color: var(--text); white-space: pre-line; overflow-wrap: anywhere;
    background: var(--surface-solid); border: 1px solid var(--border-strong); box-shadow: var(--shadow);
    pointer-events: none;
  }
</style>
