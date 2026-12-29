<script lang="ts">
/**
 * The prompt box. It looks and types like a text area, but a reference (`⟦file:src/a.ts⟧`) is drawn as a chip inside
 * the text. The prompt itself stays plain text: `value` is that text with the tokens written out, and the DOM is
 * only a view of it. A chip is one unit for the caret, Backspace turns it back into its token text so it can be
 * edited, and a typed or pasted token becomes a chip again.
 *
 * `/` opens the reference menu; a word that clearly names something opens at most three quiet suggestions. Pictures
 * and files are inserted by the composer through `reserveSpot` / `fillSpot` (a spot holds the place while the upload
 * runs), so they land where the caret was, or where they were dropped.
 */
import { mount, unmount, untrack } from 'svelte';
import { parsePrompt, refToken, type PromptRef, type RefCandidate } from '@howlness/protocol';
import { applyRef, chipRemoval, insertToken, linkSessionIds, triggerAt, type Trigger } from '../promptRefs';
import { chatStore } from '../store.svelte';
const store = chatStore();
import { refInfo, type RefScope } from '../refInfo.svelte';
import { bestIndex, loadCandidates, quietCandidates } from '../refSuggest';
import PromptChip from './PromptChip.svelte';
import RefMenu from './RefMenu.svelte';

let {
  value = $bindable(''),
  el = $bindable(),
  scope,
  placeholder = '',
  label = 'Message',
  history = [],
  onsubmit,
}: {
  value?: string;
  el?: HTMLElement | undefined;
  /** Where references are looked up, and the attachments the prompt may point at. */
  scope: RefScope;
  placeholder?: string;
  label?: string;
  /** Prompts sent before, oldest first: ArrowUp on the first line and ArrowDown on the last step through them. */
  history?: readonly string[];
  /** Enter; `later` when Ctrl (or Cmd) was held: send it after the running turn instead of into it. */
  onsubmit?: (later: boolean) => void;
} = $props();

let root = $state<HTMLDivElement | undefined>();
$effect(() => {
  el = root;
});

// The scope the chips read through: getters, so a chip follows the attachments of the draft as they change.
const chipScope: RefScope = {
  get scopeId() { return scope.scopeId; },
  get sessionId() { return scope.sessionId; },
  get attachments() { return scope.attachments; },
};

/** The text as last written to `value`; the DOM is re-drawn only when `value` differs from it. */
let lastValue = '';
let mounted = new Map<HTMLElement, ReturnType<typeof mount>>();
let composing = false;
let focused = false;
let lastOffset: number | null = null;
let initialized = false;
let spotSeq = 0;

// ---------- the DOM as text ----------

const isHost = (node: Node | null): node is HTMLElement => node instanceof HTMLElement && node.classList.contains('hl-pref-host');
const isSpot = (node: Node | null): node is HTMLElement => node instanceof HTMLElement && node.dataset.spot !== undefined;

function textOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? '';
  if (!(node instanceof HTMLElement)) return '';
  if (node.classList.contains('hl-pref-host')) return node.dataset.token ?? '';
  if (node.dataset.spot !== undefined) return '';
  if (node.tagName === 'BR') return node === root?.lastChild ? '' : '\n';
  const inner = [...node.childNodes].map(textOf).join('');
  return (node.tagName === 'DIV' || node.tagName === 'P') && node !== root?.firstChild ? `\n${inner}` : inner;
}

function serialize(): string {
  return root ? [...root.childNodes].map(textOf).join('') : '';
}

/** Text offset of a DOM position. A position inside a chip counts as before it. */
function offsetOf(node: Node, offset: number): number {
  if (!root) return 0;
  if (node === root) {
    let total = 0;
    for (let index = 0; index < offset && index < root.childNodes.length; index += 1) total += textOf(root.childNodes[index]!).length;
    return total;
  }
  let child: Node | null = node;
  while (child && child.parentNode !== root) child = child.parentNode;
  if (!child) return serialize().length;
  let total = 0;
  for (const sibling of root.childNodes) {
    if (sibling === child) break;
    total += textOf(sibling).length;
  }
  if (child.nodeType === Node.TEXT_NODE) return total + Math.min(offset, (child.nodeValue ?? '').length);
  if (isHost(child) || isSpot(child)) return total;
  if (child === node) return total + [...node.childNodes].slice(0, offset).reduce((sum, part) => sum + textOf(part).length, 0);
  return total + textOf(child).length;
}

/** The DOM position of a text offset: the end of the text before it, else just before the chip or break that holds it. */
function positionOf(offset: number): { node: Node; offset: number } {
  if (!root) return { node: document.body, offset: 0 };
  let remaining = Math.max(0, offset);
  const children = [...root.childNodes];
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index]!;
    const length = textOf(child).length;
    if (child.nodeType === Node.TEXT_NODE) {
      if (remaining <= length) return { node: child, offset: remaining };
      remaining -= length;
    } else if (length > 0) {
      if (remaining === 0) return { node: root, offset: index };
      if (remaining < length) return { node: root, offset: index + 1 };
      remaining -= length;
    }
  }
  const last = children.length - 1;
  return { node: root, offset: children[last]?.nodeName === 'BR' ? last : children.length };
}

function selectionOffsets(): { start: number; end: number } | null {
  const selection = window.getSelection();
  if (!root || !selection || selection.rangeCount === 0 || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return null;
  const a = offsetOf(selection.anchorNode!, selection.anchorOffset);
  const b = offsetOf(selection.focusNode!, selection.focusOffset);
  return { start: Math.min(a, b), end: Math.max(a, b) };
}

function setCaret(offset: number) {
  if (!root) return;
  const at = positionOf(Math.min(offset, lastValue.length));
  const range = document.createRange();
  range.setStart(at.node, at.offset);
  range.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  lastOffset = offset;
}

/** Puts `node` at a text offset, splitting the text there if needed. */
function insertNodeAt(offset: number, node: Node) {
  if (!root) return;
  const at = positionOf(offset);
  if (at.node.nodeType === Node.TEXT_NODE) {
    const text = at.node as Text;
    const rest = text.splitText(at.offset);
    text.parentNode!.insertBefore(node, rest);
  } else {
    root.insertBefore(node, root.childNodes[at.offset] ?? null);
  }
}

// ---------- drawing ----------

function chipHost(token: string, ref: PromptRef): HTMLElement {
  const host = document.createElement('span');
  host.className = 'hl-pref-host';
  host.contentEditable = 'false';
  host.dataset.token = token;
  mounted.set(host, mount(PromptChip, { target: host, props: { ref, scope: chipScope, onremove: () => removeChip(host) } }));
  return host;
}

/** The chip's ×: its token goes out of the text (and with it the chip), with nothing left of the space that held it. */
function removeChip(host: HTMLElement) {
  if (!root || !host.isConnected) return;
  const index = [...root.childNodes].indexOf(host);
  if (index < 0) return;
  const start = offsetOf(root, index);
  const range = chipRemoval(lastValue, start, start + (host.dataset.token ?? '').length);
  replaceRange(range.start, range.end, '', range.start, true);
  root.focus();
  setCaret(Math.min(range.start, lastValue.length));
}

/** Draws `text` (chips for its references) and puts the caret at `caret` when given. Open upload spots stay where they were. */
function render(text: string, caret: number | null) {
  if (!root) return;
  const spots = [...root.querySelectorAll<HTMLElement>('[data-spot]')].map((spot) => ({ spot, at: offsetOf(root!, [...root!.childNodes].indexOf(spot)) }));
  for (const app of mounted.values()) void unmount(app);
  mounted.clear();
  const parts: Node[] = [];
  for (const segment of parsePrompt(text)) {
    if (segment.type === 'text') parts.push(document.createTextNode(segment.text));
    else parts.push(chipHost(segment.token, segment.ref));
  }
  const end = document.createElement('br');
  end.className = 'hl-end';
  root.replaceChildren(...parts, end);
  for (const { spot, at } of spots) insertNodeAt(Math.min(at, text.length), spot);
  if (caret !== null) setCaret(caret);
}

/** Makes the DOM well-formed after the browser edited it its own way (a block it wrapped, a lost trailing break). */
function tidy(): boolean {
  if (!root) return false;
  const last = root.lastChild;
  let odd = !(last instanceof HTMLBRElement);
  for (const child of root.childNodes) {
    if (child.nodeType === Node.TEXT_NODE || isHost(child) || isSpot(child) || child instanceof HTMLBRElement) continue;
    odd = true;
  }
  return odd;
}

/** More tokens in the text than chips on screen: a token that was typed, pasted or expanded to edit. */
const loose = () => root !== undefined && parsePrompt(lastValue).filter((segment) => segment.type === 'ref').length !== root.querySelectorAll('.hl-pref-host').length;

// ---------- undo ----------

type Snapshot = { text: string; caret: number };
let undoStack: Snapshot[] = [];
let redoStack: Snapshot[] = [];
let lastPush = 0;

function remember(force = false) {
  const now = Date.now();
  if (!force && now - lastPush < 700) return;
  lastPush = now;
  undoStack.push({ text: lastValue, caret: selectionOffsets()?.start ?? lastValue.length });
  if (undoStack.length > 100) undoStack.shift();
  redoStack = [];
}

function travel(from: Snapshot[], to: Snapshot[]) {
  const snapshot = from.pop();
  if (!snapshot) return;
  to.push({ text: lastValue, caret: selectionOffsets()?.start ?? lastValue.length });
  lastValue = snapshot.text;
  value = snapshot.text;
  render(snapshot.text, snapshot.caret);
  lastPush = 0;
  refresh();
}

// ---------- changing the text ----------

/** Replaces [start, end) of the prompt and draws the result, with the caret after `insert`. */
function replaceRange(start: number, end: number, insert: string, caret = start + insert.length, force = true) {
  remember(force);
  const next = lastValue.slice(0, start) + insert + lastValue.slice(end);
  lastValue = next;
  value = next;
  render(next, focused ? caret : null);
  lastOffset = caret;
  refresh();
}

function oninput(event: Event) {
  if (composing || !root) return;
  const next = serialize();
  const typed = event as InputEvent;
  if (next !== lastValue) {
    remember();
    recall = -1;
    lastValue = next;
    value = next;
  }
  const caret = selectionOffsets()?.start ?? next.length;
  lastOffset = caret;
  // A finished token typed by hand, or any structure the browser made on its own, is redrawn; a token being
  // edited (Backspace expanded it) stays text until the caret leaves or the box loses focus.
  if (tidy() || (typed.inputType === 'insertText' && typeof typed.data === 'string' && typed.data.includes('⟧') && loose())) render(next, caret);
  refresh();
}

function onpaste(event: ClipboardEvent) {
  const data = event.clipboardData;
  if (!data || data.files.length > 0) return;
  const text = data.getData('text/plain');
  if (!text) return;
  event.preventDefault();
  const range = selectionOffsets() ?? { start: lastValue.length, end: lastValue.length };
  replaceRange(range.start, range.end, linkSessionIds(text.replace(/\r\n?/g, '\n'), (id) => !!store.session(id)));
}

function ondrop(event: DragEvent) {
  const data = event.dataTransfer;
  if (!data || data.files.length > 0) return;
  const text = data.getData('text/plain');
  event.preventDefault();
  if (!text) return;
  const at = offsetAtPoint(event.clientX, event.clientY) ?? lastValue.length;
  replaceRange(at, at, linkSessionIds(text.replace(/\r\n?/g, '\n'), (id) => !!store.session(id)));
}

function offsetAtPoint(x: number, y: number): number | null {
  if (!root) return null;
  const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null; caretRangeFromPoint?: (x: number, y: number) => Range | null };
  const range = doc.caretRangeFromPoint?.(x, y);
  const position = range ? { node: range.startContainer, offset: range.startOffset } : (() => {
    const hit = doc.caretPositionFromPoint?.(x, y);
    return hit ? { node: hit.offsetNode, offset: hit.offset } : null;
  })();
  if (!position || !root.contains(position.node)) return null;
  return offsetOf(position.node, position.offset);
}

/** Backspace right after a chip turns it back into its token text, caret at the end, so it can be edited. */
function expandChipBefore(): boolean {
  const range = selectionOffsets();
  if (!root || !range || range.start !== range.end) return false;
  const at = positionOf(range.start);
  let previous: Node | null = null;
  if (at.node === root) previous = root.childNodes[at.offset - 1] ?? null;
  else if (at.node.nodeType === Node.TEXT_NODE && at.offset === 0) previous = at.node.previousSibling;
  if (!isHost(previous)) return false;
  const token = previous.dataset.token ?? '';
  const text = document.createTextNode(token);
  const app = mounted.get(previous);
  if (app) void unmount(app);
  mounted.delete(previous);
  previous.replaceWith(text);
  // Merge with the neighbouring text so the caret and the next edit behave like ordinary text.
  root.normalize();
  setCaret(range.start);
  lastValue = serialize();
  value = lastValue;
  remember(true);
  refresh();
  return true;
}

// ---------- the menu ----------

let trigger = $state<Trigger | null>(null);
let candidates = $state<RefCandidate[]>([]);
let active = $state(0);
let navigated = $state(false);
let loading = $state(false);
let anchor = $state({ left: 0, top: 0, bottom: 0 });
let dismissed: { kind: Trigger['kind']; start: number } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let infoTimer: ReturnType<typeof setTimeout> | undefined;
let seq = 0;

const quiet = $derived(trigger?.kind === 'word' ? quietCandidates(trigger.query, candidates) : []);
const items = $derived(trigger?.kind === 'word' ? quiet : candidates);
const open = $derived(!!trigger && (trigger.kind === 'slash' || items.length > 0));

function placeAnchor() {
  const selection = window.getSelection();
  let rect: DOMRect | null = null;
  if (selection && selection.rangeCount > 0) {
    const range = selection.getRangeAt(0).cloneRange();
    range.collapse(true);
    rect = range.getClientRects()[0] ?? null;
    if (!rect || (rect.width === 0 && rect.height === 0 && rect.top === 0)) rect = null;
  }
  const box = rect ?? root?.getBoundingClientRect();
  if (box) anchor = { left: box.left, top: box.top, bottom: box.bottom };
}

function refresh() {
  clearTimeout(infoTimer);
  infoTimer = setTimeout(() => void refInfo.ensure(chipScope, lastValue), 120);
  const range = selectionOffsets();
  let next: Trigger | null = null;
  if (focused && range && range.start === range.end && !composing) next = triggerAt(lastValue, range.start);
  if (next && dismissed && dismissed.kind === next.kind && dismissed.start === next.start) next = null;
  else if (!next) dismissed = null;
  const changed = JSON.stringify(next) !== JSON.stringify(trigger);
  if (!changed) return;
  const queryChanged = (next?.query ?? '') !== (trigger?.query ?? '') || next?.kind !== trigger?.kind;
  trigger = next;
  if (!next) {
    clearTimeout(timer);
    candidates = [];
    return;
  }
  if (queryChanged) {
    active = 0;
    navigated = false;
  }
  placeAnchor();
  schedule(next);
}

function schedule(next: Trigger) {
  clearTimeout(timer);
  const mine = ++seq;
  loading = true;
  timer = setTimeout(async () => {
    try {
      const rows = await loadCandidates({
        scopeId: scope.scopeId,
        sessionId: scope.sessionId,
        query: next.query,
        groups: next.kind === 'slash' ? next.groups : ['files', 'artifacts', 'openspec', 'scm'],
        attachments: scope.attachments,
      });
      if (mine === seq) {
        candidates = rows;
        if (!navigated) active = next.kind === 'slash' ? bestIndex(rows, next.query) : 0;
      }
    } catch {
      if (mine === seq) candidates = [];
    } finally {
      if (mine === seq) loading = false;
    }
    // A query nothing matches stops getting in the way: the reader is typing a path or a URL, not asking for a reference.
    if (mine === seq && trigger?.kind === 'slash' && candidates.length === 0 && next.query.trim().length >= 3) dismiss();
  }, next.kind === 'slash' ? 50 : 220);
}

function dismiss() {
  if (trigger) dismissed = { kind: trigger.kind, start: trigger.start };
  trigger = null;
  candidates = [];
  clearTimeout(timer);
  seq += 1;
}

function pick(candidate: RefCandidate) {
  const at = trigger;
  if (!at) return;
  const out = applyRef(lastValue, at, candidate.ref);
  trigger = null;
  candidates = [];
  dismissed = null;
  seq += 1;
  remember(true);
  lastValue = out.text;
  value = out.text;
  render(out.text, out.caret);
  root?.focus();
  setCaret(out.caret);
  refresh();
}

function keydown(event: KeyboardEvent) {
  if (composing || event.isComposing) return;
  // A key on something inside the box that is not the text itself (a chip's ×) behaves as that control says.
  if (event.target !== root) return;
  if (open) {
    const count = items.length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (count > 0) {
        event.preventDefault();
        active = (active + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
        navigated = true;
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      return;
    }
    // Only Tab inserts a reference: Enter always keeps meaning "send" (or a new line with Shift).
    if (event.key === 'Tab' && !event.shiftKey && items[active]) {
      event.preventDefault();
      pick(items[active]!);
      return;
    }
  }
  const mod = event.ctrlKey || event.metaKey;
  if (mod && !event.altKey && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) travel(redoStack, undoStack);
    else travel(undoStack, redoStack);
    return;
  }
  if (mod && !event.altKey && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    travel(redoStack, undoStack);
    return;
  }
  if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !mod && !event.altKey && !event.shiftKey && history.length > 0) {
    const range = selectionOffsets();
    const up = event.key === 'ArrowUp';
    // History is only reached from the very start of the prompt (Up) while writing; the arrows otherwise move the caret.
    // Once a past prompt is on screen (nothing typed since), they keep stepping through the history from wherever the caret is.
    const collapsed = range !== null && range.start === range.end;
    const atEdge = collapsed && (recall !== -1 || (up && range.start === 0));
    if (atEdge && (up || recall !== -1)) {
      event.preventDefault();
      step(up);
      return;
    }
  }
  if (event.key === 'Backspace' && !mod && expandChipBefore()) {
    event.preventDefault();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    if (event.shiftKey) {
      const range = selectionOffsets() ?? { start: lastValue.length, end: lastValue.length };
      replaceRange(range.start, range.end, '\n', undefined, false);
    } else {
      onsubmit?.(mod);
    }
  }
}

// ---------- prompt history ----------

/** Which prompt of `history` is shown, or -1 for the text being written (kept in `stash` while browsing). */
let recall = -1;
let stash = '';

function step(older: boolean) {
  if (recall === -1) {
    if (!older) return;
    stash = lastValue;
    recall = history.length;
  }
  const next = recall + (older ? -1 : 1);
  if (next < 0) return;
  const text = next >= history.length ? stash : history[next]!;
  remember(true);
  recall = next >= history.length ? -1 : next;
  lastValue = text;
  value = text;
  render(text, text.length);
  refresh();
}

// ---------- what the composer calls ----------

export function focus() {
  root?.focus();
  if (root && lastOffset !== null) setCaret(lastOffset);
}

/**
 * Holds a place for something still uploading: at `point` (a drop), else at the caret, else at the end. Returns the
 * spot's id; `fillSpot` puts the reference there when it is known.
 */
export function reserveSpot(point?: { x: number; y: number }): string {
  const id = `spot${(spotSeq += 1)}`;
  const spot = document.createElement('span');
  spot.className = 'hl-spot';
  spot.contentEditable = 'false';
  spot.dataset.spot = id;
  spot.textContent = 'uploading…';
  const at = (point ? offsetAtPoint(point.x, point.y) : null) ?? selectionOffsets()?.start ?? lastOffset ?? lastValue.length;
  insertNodeAt(Math.min(at, lastValue.length), spot);
  return id;
}

/** Replaces the spot by the reference's chip (or removes it when the upload failed). False when the reader already deleted the spot. */
export function fillSpot(id: string, ref: PromptRef | null): boolean {
  const spot = root?.querySelector<HTMLElement>(`[data-spot="${id}"]`);
  if (!root || !spot) return false;
  const at = offsetOf(root, [...root.childNodes].indexOf(spot));
  spot.remove();
  if (!ref) return true;
  const out = insertToken(lastValue, at, refToken(ref));
  replaceRange(0, lastValue.length, out.text, out.caret, true);
  return true;
}

/** Puts a reference at the caret (or at the end when the box was never focused). */
export function insertRef(ref: PromptRef) {
  const at = selectionOffsets()?.start ?? lastOffset ?? lastValue.length;
  const out = insertToken(lastValue, at, refToken(ref));
  replaceRange(0, lastValue.length, out.text, out.caret, true);
}

// ---------- wiring ----------

$effect(() => {
  const next = value;
  const box = root;
  if (!box) return;
  untrack(() => {
    if (initialized && next === lastValue) return;
    initialized = true;
    recall = -1;
    lastValue = next;
    render(next, document.activeElement === box ? next.length : null);
    refresh();
  });
});

// A change of the draft's attachments (a number arrives, one is removed) re-reads what the chips show.
$effect(() => {
  void scope.attachments.length;
  void scope.sessionId;
  untrack(() => void refInfo.ensure(chipScope, lastValue));
});

$effect(() => {
  const onselection = () => {
    const range = selectionOffsets();
    if (!range) return;
    lastOffset = range.start;
    if (focused) refresh();
  };
  document.addEventListener('selectionchange', onselection);
  return () => {
    document.removeEventListener('selectionchange', onselection);
    clearTimeout(timer);
    clearTimeout(infoTimer);
    for (const app of mounted.values()) void unmount(app);
    mounted.clear();
  };
});
</script>

<div class="hl-editor-wrap">
  {#if value === '' && placeholder}
    <div class="hl-editor-placeholder" aria-hidden="true">{placeholder}</div>
  {/if}
  <div bind:this={root} class="hl-editor" data-prompt-editor contenteditable="true" role="textbox" tabindex="0" aria-multiline="true" aria-label={label}
    spellcheck="true"
    oninput={oninput} onkeydown={keydown} onpaste={onpaste} ondrop={ondrop}
    oncompositionstart={() => (composing = true)}
    oncompositionend={() => { composing = false; oninput(new Event('input')); }}
    onfocus={() => { focused = true; refresh(); }}
    onblur={() => {
      focused = false;
      if (loose()) render(lastValue, null);
      refresh();
    }}></div>
  {#if open && trigger}
    <RefMenu items={items} {active} quiet={trigger.kind === 'word'} {loading} query={trigger.query} {anchor}
      onpick={pick} onclose={dismiss} onhover={(index) => { active = index; }} />
  {/if}
</div>

<style>
  .hl-editor-wrap { position: relative; display: grid; grid-template-columns: minmax(0, 1fr); }
  .hl-editor, .hl-editor-placeholder {
    grid-area: 1 / 1; min-width: 0; padding: var(--prompt-editor-padding, 4px) 0;
    white-space: pre-wrap; overflow-wrap: anywhere;
    font: var(--chat-prompt-size)/1.5 var(--chat);
  }
  /* The placeholder shares the editor's grid cell instead of floating over it: when it wraps in a narrow box it
     takes the room it needs, so nothing below it is painted over. It never takes a click away from the editor. */
  .hl-editor-placeholder { pointer-events: none; user-select: none; color: var(--faint, var(--muted)); }
  .hl-editor {
    min-height: 1.5em; /* Scrolls inside itself past ~40% of the window (less in a short one: the window minus what sits above and below the box), so the controls and footer stay on screen. */
    max-height: clamp(56px, calc(100dvh - 430px), 40dvh); overflow-y: auto; outline: none; cursor: text;
    color: var(--text);
  }
  /* A narrow window stacks the header above the chat and the pickers under the box: leave them more room. */
  @media (max-width: 700px) { .hl-editor { max-height: clamp(64px, calc(100dvh - 640px), 30dvh); } }
  .hl-editor :global(.hl-pref-host) { display: inline; }
  .hl-editor :global(.hl-spot) {
    display: inline-block; padding: 0 6px; margin: 0 1px; border: 1px dashed var(--border-strong); border-radius: 4px;
    color: var(--muted); font: var(--type-code)/1.45 var(--mono); user-select: none;
  }
</style>
