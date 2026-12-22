<script lang="ts">
/**
 * The app's one tooltip: the small solid label the workspace tabs showed on hover, now for every element that has a
 * `title` (or a `data-tip`). One listener for the whole page, so no component asks for it: a native tooltip would
 * show beside it, so the `title` is lifted off the element while the pointer is on it and put back afterwards.
 * Elements that already carry their own label keep it: `data-label` on a scope tab counts as its tip.
 *
 * Keeping it up is the hard part, because the app re-renders: a streamed row, the live strip or a counter that
 * updates every second re-applies `title` to the element under the pointer, an element can mount under a pointer
 * that has not moved, and a growing log scrolls itself (and shifts what is above it) while the pointer stays put.
 * All are watched here (`reconcile`, `settle`): the title only goes back when the pointer or focus has really left,
 * and a tip whose target is still under the pointer stays up, moved to the target's new place. Only a target that
 * slid out from under the pointer or off the screen takes the tip down.
 */
import { onMount } from 'svelte';

/**
 * Development only: name the elements that still rely on `title` instead of `data-tip`, once each, so the ones the
 * app's own tooltip has to cover are visible in the console rather than silently hidden.
 */
const reported = new WeakSet<Element>();

function reportLift(el: HTMLElement, title: string): void {
  if (!import.meta.env.DEV || reported.has(el)) return;
  reported.add(el);
  const tag = el.tagName.toLowerCase();
  const classes = [...el.classList].filter((name) => !name.startsWith('svelte-')).slice(0, 3).join('.');
  console.debug(`[tooltip] lifted title "${title.slice(0, 80)}" from ${tag}${classes ? `.${classes}` : ''}`);
}


const DELAY_MS = 350;
/**
 * A tooltip that waits is right for a whole page, but a graph of small targets reads better with its label at once:
 * `data-tip-immediate` on the element asks for that, so only those hasten and every other tip keeps the delay.
 */
const IMMEDIATE = 'data-tip-immediate';
/** A plain element, not reactive state: a focused node being removed fires `focusout` in the middle of Svelte's teardown. */
let tip: HTMLElement | null = null;

let current: HTMLElement | null = null;
let lifted: { el: HTMLElement; title: string } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
/** What the tip for `current` says: kept so a re-rendered replacement under the same pointer is recognised as the same target. */
let words = '';
/** Whether the tip is on screen for `current`: one still waiting out its delay is not. */
let shown = false;
/** The last pointer position, for finding what is under a still pointer when the page changes beneath it. */
let pointer: { x: number; y: number } | null = null;
let observer: MutationObserver | null = null;

function tipOf(start: EventTarget | null): HTMLElement | null {
  const el = start instanceof Element ? start.closest<HTMLElement>('[title], [data-tip], .hz-tab[data-label]') : null;
  if (!el) return null;
  return labelOf(el) ? el : null;
}

/** The label a tip on `el` would show: the `title` it has not had lifted yet, or its own `data-tip` / `data-label`. */
function labelOf(el: HTMLElement): string {
  return el.getAttribute('title') || el.dataset.tip || tabTip(el);
}

/** A workspace view tab: its name where only its icon fits, else what it is for. */
function tabTip(el: HTMLElement): string {
  if (!el.dataset.label) return '';
  const name = el.querySelector<HTMLElement>('.hz-tab-name');
  return name && name.offsetWidth > 0 ? el.getAttribute('aria-description') ?? '' : el.dataset.label;
}

/** The element a tip is on, and every ancestor of it that carries the same label: a re-render can put it back on any. */
function titledUnder(el: HTMLElement | null): void {
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    if (!node.hasAttribute('title')) continue;
    const title = node.getAttribute('title') ?? '';
    if (!lifted) lifted = { el: node, title };
    else if (node !== lifted.el) { node.removeAttribute('title'); continue; }
    // A component that set a new title while it was lifted wins over the one it replaced.
    else lifted.title = title;
    node.removeAttribute('title');
  }
}

function restore(): void {
  if (!lifted) return;
  // A component that set a new title while it was lifted wins over the one it replaced.
  if (!lifted.el.hasAttribute('title')) lifted.el.setAttribute('title', lifted.title);
  lifted = null;
}

/**
 * Whether the pointer or the keyboard focus is still on the element a tip belongs to. The box is checked first: an
 * inline element's own box can be a few pixels off where `elementFromPoint` lands (a gap in the text), and the title
 * must never come back while the reading is genuinely still on it.
 */
function stillOn(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (el.contains(document.activeElement)) return true;
  if (!pointer) return false;
  const box = el.getBoundingClientRect();
  if (pointer.x >= box.left && pointer.x <= box.right && pointer.y >= box.top && pointer.y <= box.bottom) return true;
  const under = document.elementFromPoint(pointer.x, pointer.y);
  return !!under && (el === under || el.contains(under));
}

/** Whether `el` is in the window at all: a row scrolled out of its pane still has a box, but nothing of it shows. */
function onScreen(el: HTMLElement): boolean {
  const box = el.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 && box.top < window.innerHeight && box.left < window.innerWidth;
}

/** Whether a tip for `el` still has a target: in the page, under the pointer (or focus) and on screen. */
function staysOn(el: HTMLElement | null): el is HTMLElement {
  return !!el && el.isConnected && stillOn(el) && onScreen(el);
}

/**
 * The label goes back only when the pointer and the focus have left: `hide()` is also what a keypress or a mousedown
 * calls while the reader is still on the element, and putting the title back there hands the page to the browser's own
 * tooltip right after ours. The tip itself goes off screen at once; a scroll or a re-render keeps it (`settle`,
 * `reconcile`).
 */
function hide(force = false): void {
  clearTimeout(timer);
  if (tip) tip.style.display = 'none';
  shown = false;
  if (!force && stillOn(current)) {
    // Still on it: keep `current` (so the next keypress or re-render is judged the same way) and the label off.
    titledUnder(lifted?.el ?? current);
    return;
  }
  current = null;
  words = '';
  restore();
}

/**
 * The page scrolled under a pointer that has not moved: a streaming turn pins the thread to its end, and every append
 * shifts what is above it. A tip whose target is still under the pointer stays and moves with it; a target that slid
 * out from under the pointer or off the screen is no longer hovered, so its tip goes and its title comes back.
 */
function settle(): void {
  if (!current) return;
  if (staysOn(current)) {
    titledUnder(lifted?.el ?? current);
    if (shown && tip) place(current);
    return;
  }
  hide(true);
}

/** A re-render put `title` back on the target or replaced the hovered node: keep the tip only for a target still there. */
function reconcile(): void {
  if (current) {
    if (!current.isConnected) {
      // The hovered node was replaced: the node now under the still pointer with the same label is the same target.
      const under = pointer ? document.elementFromPoint(pointer.x, pointer.y) : null;
      const next = under ? tipOf(under) : null;
      if (next && labelOf(next) === words) {
        if (lifted) { if (lifted.el.isConnected) restore(); lifted = null; }
        adopt(next);
        if (shown && tip && onScreen(next)) place(next);
        return;
      }
      hide(true);
    } else {
      // A re-render can put `title` back (possibly a new one) while the pointer is still on the element.
      const label = labelOf(current);
      if (label && label !== words) {
        words = label;
        if (shown && tip) tip.textContent = words;
      }
      titledUnder(current);
      if (staysOn(current)) {
        if (shown && tip) place(current);
        return;
      }
      hide(true);
    }
  }
  elementAt();
}

/** A node appeared under a pointer that has not moved: treat it as entered, or the browser shows its own tooltip. */
function elementAt(): void {
  if (!pointer || current) return;
  const under = document.elementFromPoint(pointer.x, pointer.y);
  if (under) enter({ target: under } as unknown as Event);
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

/** Take `el` as the target: remember what its tip says and lift its native `title`, so only our tip can show for it. */
function adopt(el: HTMLElement): void {
  current = el;
  const title = el.getAttribute('title');
  words = title || el.dataset.tip || tabTip(el);
  if (title) {
    reportLift(el, title);
    lifted = { el, title };
    el.removeAttribute('title');
  }
}

function enter(event: Event): void {
  const el = tipOf(event.target);
  if (el === current) return;
  hide(true);
  if (!el) return;
  adopt(el);
  timer = setTimeout(() => {
    timer = undefined;
    // The target can have scrolled out, gone, or been replaced while the tip waited: show only for one still there.
    if (!staysOn(current) || !tip) return;
    tip.textContent = words;
    tip.style.cssText = 'left:0;top:0;visibility:hidden';
    tip.style.display = 'block';
    shown = true;
    // Measure once it is in the page, then put it where it belongs.
    requestAnimationFrame(() => { if (current && shown) place(current); });
  }, el.hasAttribute(IMMEDIATE) || el.querySelector?.(`[${IMMEDIATE}]`) ? 0 : DELAY_MS);
}

function leave(event: Event): void {
  const related = (event as MouseEvent).relatedTarget;
  if (current && related instanceof Node && current.contains(related)) return;
  hide(true);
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
  document.addEventListener('focusout', () => hide(true), opts);
  document.addEventListener('mousedown', () => hide(), opts);
  document.addEventListener('keydown', () => hide(), opts);
  document.addEventListener('scroll', () => settle(), opts);
  window.addEventListener('blur', () => hide(true));
  // Where the pointer is, for an element that appears under it; and what a re-render does to the label in hand.
  const track = (event: PointerEvent | MouseEvent) => {
    pointer = { x: event.clientX, y: event.clientY };
    // A disabled control fires no `mouseover` in Chrome, so a tip on one never appears: while nothing is shown, the
    // element under the pointer is resolved directly. It is the same element `mouseover` would have named.
    if (!current) {
      const under = document.elementFromPoint(pointer.x, pointer.y);
      if (under) enter({ target: under } as unknown as Event);
    }
  };
  document.addEventListener('pointermove', track, opts);
  document.addEventListener('pointerdown', track, opts);
  document.addEventListener('pointerleave', () => { pointer = null; }, opts);
  observer = new MutationObserver((records) => {
    if (!current) {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element || node.nodeType === Node.TEXT_NODE) { elementAt(); return; }
        }
      }
      return;
    }
    // Every record of a batch is a node or a label change: the page moved or re-rendered under the tip.
    reconcile();
  });
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['title', 'data-tip'] });
  return () => {
    hide(true);
    observer?.disconnect();
    observer = null;
    pointer = null;
    words = '';
    tip?.remove();
    tip = null;
    document.removeEventListener('mouseover', enter, opts);
    document.removeEventListener('focusin', enter, opts);
    document.removeEventListener('mouseout', leave, opts);
  };
});
</script>

<style>
  :global(.hl-tooltip) {
    position: fixed; z-index: var(--layer-tip); max-width: min(340px, calc(100vw - 16px)); padding: 3px 8px;
    font-size: var(--type-hint); line-height: 1.4; color: var(--text); white-space: pre-line; overflow-wrap: anywhere;
    background: var(--surface-solid); border: 1px solid var(--border-strong); box-shadow: var(--shadow);
    pointer-events: none;
  }
</style>
