/**
 * Lifts a popup out of the page flow: the node moves to the document body and is placed with fixed coordinates from
 * its anchor (the element it was written in), so no ancestor's overflow or containment (a card, the one-line session
 * header, the composer) can clip it. It opens upward when there is more room above, downward otherwise, its height is
 * capped to the room it has (it scrolls inside), and it stays inside the window horizontally.
 * Use it as `use:floating` on the popup; `align: 'end'` lines the popup's right edge up with the anchor's.
 */
export function floating(node: HTMLElement, options: { align?: 'start' | 'end'; maxHeight?: number; prefer?: 'down' | 'up' } = {}) {
  const anchor = node.parentElement;
  const end = options.align === 'end' || node.classList.contains('hl-picker-pop-end');
  const limit = options.maxHeight ?? 340;
  const MARGIN = 8;
  const GAP = 4;
  document.body.appendChild(node);
  node.style.position = 'fixed';
  function place() {
    if (!anchor || !anchor.isConnected) return;
    const rect = anchor.getBoundingClientRect();
    // Measuring without a cap clamps the scroll position to 0, so put it back afterwards.
    const scrolled = node.scrollTop;
    node.style.maxHeight = 'none';
    const wanted = Math.min(limit, node.scrollHeight + 2);
    const above = rect.top - GAP - MARGIN;
    const below = window.innerHeight - rect.bottom - GAP - MARGIN;
    // Up when the whole popup fits above and not below, or when neither side fits and above has more room.
    // A popup that asked for "down" opens below its anchor whenever it fits there, even if it would fit above too.
    const up = options.prefer === 'down'
      ? below < wanted && (above >= wanted || above >= below)
      : above >= wanted || above >= below;
    const room = Math.max(80, up ? above : below);
    node.style.maxHeight = `${Math.min(limit, room)}px`;
    if (up) { node.style.bottom = `${window.innerHeight - rect.top + GAP}px`; node.style.top = 'auto'; }
    else { node.style.top = `${rect.bottom + GAP}px`; node.style.bottom = 'auto'; }
    const width = node.getBoundingClientRect().width;
    const wish = end ? rect.right + 8 - width : rect.left;
    node.style.left = `${Math.max(MARGIN, Math.min(wish, window.innerWidth - width - MARGIN))}px`;
    node.scrollTop = scrolled;
  }
  // Scrolling inside the popup does not move its anchor, so it needs no re-placement.
  const onScroll = (event: Event) => { if (event.target !== node && !node.contains(event.target as Node)) place(); };
  place();
  const observer = new ResizeObserver(place);
  observer.observe(node);
  window.addEventListener('resize', place);
  window.addEventListener('scroll', onScroll, true);
  return { destroy: () => { observer.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', onScroll, true); node.remove(); } };
}
