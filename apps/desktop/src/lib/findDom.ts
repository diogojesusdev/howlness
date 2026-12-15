/**
 * The DOM half of the in-session search. The match list comes from the transcript (`sessionFind.ts`), so it
 * covers items that are folded away; here the same query is located in what is mounted, to paint and scroll to it.
 * Painting uses the CSS Custom Highlight API, so the message markup stays untouched (no wrapping, no re-render).
 */
import { occurrences } from './sessionFind';

const SKIP = 'button, .ws-block-label, [data-find-skip], textarea, input, script, style';

interface HighlightRegistry {
  set(name: string, value: unknown): void;
  delete(name: string): void;
}
type HighlightCtor = new (...ranges: Range[]) => unknown;

const registry = (): HighlightRegistry | null => {
  const css = (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS;
  return css?.highlights ?? null;
};

/** The text nodes of one item the reader can read (labels and buttons are not part of what is searched). */
function readableNodes(root: Element, skip = SKIP): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  return nodes;
}

/** Matches in one document, including words split across inline markup, without changing its DOM. */
export function textRanges(root: HTMLElement, query: string, skip = SKIP): Range[] {
  const needle = query.trim();
  if (!needle) return [];
  const nodes = readableNodes(root, skip);
  if (!nodes.length) return [];
  const text = nodes.map((node) => node.data).join('');
  const ranges: Range[] = [];
  let nodeIndex = 0;
  let nodeStart = 0;
  for (const start of occurrences(text, needle)) {
    const end = start + needle.length;
    while (nodeIndex < nodes.length - 1 && nodeStart + nodes[nodeIndex]!.length <= start) {
      nodeStart += nodes[nodeIndex]!.length;
      nodeIndex += 1;
    }
    const range = document.createRange();
    range.setStart(nodes[nodeIndex]!, start - nodeStart);
    let endIndex = nodeIndex;
    let endStart = nodeStart;
    while (endIndex < nodes.length - 1 && endStart + nodes[endIndex]!.length < end) {
      endStart += nodes[endIndex]!.length;
      endIndex += 1;
    }
    range.setEnd(nodes[endIndex]!, Math.min(nodes[endIndex]!.length, end - endStart));
    ranges.push(range);
  }
  return ranges;
}

/** Every hit of `query` in the mounted items, keyed by the item's id, each list in reading order. */
export function scanRanges(root: HTMLElement, query: string): Map<string, Range[]> {
  const found = new Map<string, Range[]>();
  const needle = query.trim();
  if (!needle) return found;
  for (const holder of root.querySelectorAll<HTMLElement>('[data-find-id]')) {
    const id = holder.dataset.findId ?? '';
    const ranges = textRanges(holder, needle);
    if (!ranges.length) continue;
    found.set(id, (found.get(id) ?? []).concat(ranges));
  }
  return found;
}

/** Paints all hits, and the current one on top. */
export function paintHighlights(all: Range[], current: Range | null, name = 'hl-find'): void {
  const highlights = registry();
  const Highlight = (globalThis as { Highlight?: HighlightCtor }).Highlight;
  if (!highlights || !Highlight) return;
  if (all.length) highlights.set(name, new Highlight(...all));
  else highlights.delete(name);
  if (current) highlights.set(`${name}-current`, new Highlight(current));
  else highlights.delete(`${name}-current`);
}

export function clearHighlights(name = 'hl-find'): void {
  paintHighlights([], null, name);
}

/** Opens every closed `<details>` around a node, so a hit inside a folded tool card or reasoning is visible. */
export function openAncestors(node: Node): void {
  for (let element = node.parentElement; element; element = element.parentElement) {
    if (element instanceof HTMLDetailsElement && !element.open) element.open = true;
  }
}
