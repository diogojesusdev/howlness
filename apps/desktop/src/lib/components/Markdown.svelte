<script lang="ts">
import { mount, unmount } from 'svelte';
import type { PromptRef } from '@howlness/protocol';
import { parseInternalHref } from '../internalLinks';
import { inlineSessionRef } from '../inlineSessionRef';
import type { RefScope } from '../refInfo.svelte';
import PromptChip from './PromptChip.svelte';
import { fileNames } from '../fileNames.svelte';
import { fileExists, type FileRefContext } from '../fileExists.svelte';
import { openInternal } from '../openInternal';
import { renderMarkdown, type ImageSources } from '../markdown';
import ImagePreview from './ImagePreview.svelte';
import { replyTime, type ReplyTail } from '../replyTime';
import { chatStore } from '../store.svelte';
const store = chatStore();
import DiagramViewer from './DiagramViewer.svelte';

let { text = '', proseClass = '', streaming = false, github = false, tail = null, history = false, agentLinks = false, sharedSession, imageSession }: {
  text?: string; proseClass?: string; streaming?: boolean; github?: boolean; tail?: ReplyTail | null; history?: boolean; agentLinks?: boolean; sharedSession?: (id: string) => void;
  /** Whose folder a relative image path starts from, when it is not the open session's (an artifact's author). */
  imageSession?: string | null;
} = $props();

let host = $state<HTMLDivElement | undefined>();
// Two primitives, not one freshly built object per store change: `chips` used to be a new object on every session
// list update, so every message on screen re-rendered — and re-parsed and re-sanitised — while a turn streamed.
const change = $derived(store.changeOfSession(store.sessionId));
const jiraBase = $derived(store.app?.settings.jiraBaseUrl ?? null);
// A bare file name (`PromptEditor.svelte`) becomes a link once the scope's file names are known; that read is what
// makes the message render again with them.
const names = $derived(fileNames.lookup(store.scopeId));
const fileContext = $derived<FileRefContext>({ scopeId: store.scopeId, sessionId: store.sessionId, change });
// A file reference is a link only when the file exists: the scope's file index answers at once for the files it lists,
// and `fileExists.ensure` asks the engine about the rest and redraws the message with the answer. Anything unknown
// stays plain code or text, so a missing file is never clickable, even for the moment before the answer arrives.
const images = $derived.by((): ImageSources => {
  const sessionId = imageSession ?? store.sessionId;
  const scopeId = store.scopeId;
  return {
    key: `${scopeId}|${sessionId}`,
    url: (ref) => ref.kind === 'path' ? store.api.imageFileUrl(ref.path, sessionId, scopeId)
      : ref.kind === 'attachment' ? store.api.attachmentUrl(ref.id)
        : scopeId ? store.api.artifactRawUrl(scopeId, ref.id) : null,
  };
});
/** The picture open full screen. */
let picture = $state<{ name: string; src: string } | null>(null);

const drawn = $derived.by(() => {
  const seen = new Set<string>();
  if (sharedSession) return { html: renderMarkdown(text, { github: true, wrapTables: history }), seen };
  const exists = fileExists.lookup(fileContext, seen);
  const html = renderMarkdown(text, { highlight: !streaming, chips: { change, jiraBase }, github, fileNames: names, fileExists: exists, wrapTables: history, agentLinks, images });
  return { html, seen };
});
let rendered = $derived(drawn.html);
let mermaidReady = false;

/**
 * The composer's own chip for a session the reply mentions: `markdown.ts` leaves a `span[data-session-id]` where the
 * link was, and this page mounts `PromptChip` into it (state mark, emoji, title, click opens the session), so a reply and
 * the prompt box draw one chip. A session that is gone or archived keeps its label as plain text.
 */
const chipScope: RefScope = {
  get scopeId() { return store.scopeId; },
  get sessionId() { return store.sessionId; },
  get attachments() { return []; },
};
/** The chips mounted into the message now: a re-render replaces the markup, so they are unmounted and made again. */
let mounted: Array<{ instance: Record<string, unknown>; node: HTMLElement }> = [];

const TAIL_BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, dt, dd, figcaption, td, th';
const TAIL_CONTAINERS = 'ul, ol, blockquote, details, table, tbody, thead, tr';

/** The last block in the prose that can carry an inline tail (a paragraph, list item, heading, cell). */
function tailTarget(root: HTMLElement): HTMLElement | null {
  let node = root.lastElementChild;
  while (node) {
    if (node.matches(TAIL_BLOCKS)) {
      // A loose list item wraps its text in a paragraph: put the tail in that paragraph, on the text line.
      const last = node.lastElementChild;
      if (last && (last.matches(TAIL_BLOCKS) || last.matches(TAIL_CONTAINERS))) {
        node = last;
        continue;
      }
      return node as HTMLElement;
    }
    if (!node.matches(TAIL_CONTAINERS)) return null;
    node = node.lastElementChild;
  }
  return null;
}

/** Puts the reply's time (the whole turn when measured, else the model's generation) at the end of its last line. */
function drawReplyTime(root: HTMLDivElement, seen: ReplyTail | null | undefined) {
  for (const old of [...root.querySelectorAll('.hl-reply-time')]) old.remove();
  const label = replyTime(seen?.ms, seen?.wholeTurn ?? false);
  if (!label) return;
  const span = document.createElement('span');
  span.className = 'hl-reply-time';
  span.dataset.tip = label.tip;
  span.textContent = label.text;
  const target = tailTarget(root);
  if (target) target.append(span);
  else {
    span.classList.add('hl-reply-time-block');
    root.append(span);
  }
}

function drawSessionChips(root: HTMLDivElement) {
  for (const { instance } of mounted) {
    try {
      void unmount(instance);
    } catch {
      // the node is already gone with the old markup
    }
  }
  mounted = [];
  const sessions = store.app?.sessions ?? [];
  for (const node of [...root.querySelectorAll<HTMLElement>('span[data-session-id]')]) {
    const ref = inlineSessionRef(node.dataset.sessionId ?? '', sessions);
    if (ref.kind !== 'chip') continue;
    const label = node.textContent ?? '';
    node.textContent = '';
    // The chip brings its own label; a session with no title falls back to the words the agent wrote.
    if (!ref.session.title) node.textContent = label;
    const instance = mount(PromptChip, { target: node, props: { ref: { kind: 'session', id: ref.session.id } as PromptRef, scope: chipScope } });
    mounted.push({ instance: instance as unknown as Record<string, unknown>, node });
  }
}

/** What each drawn diagram shows, by the figure in the message that shows it. */
const diagrams = new WeakMap<Element, { svg: string; code: string }>();
/** The diagram the viewer has open, if any: one viewer per surface, and only while it is open. */
let viewer = $state<{ svg: string; code: string } | null>(null);

async function drawMermaid(root: HTMLDivElement) {
  const nodes = [...root.querySelectorAll<HTMLElement>('.hl-mermaid:not([data-done])')];
  if (nodes.length === 0) return;
  try {
    const mermaid = (await import('mermaid')).default;
    if (!mermaidReady) {
      mermaid.initialize({ startOnLoad: false, theme: 'dark', securityLevel: 'strict', darkMode: true, themeVariables: { background: '#1f1b18', primaryColor: '#2b2622', primaryTextColor: '#e3d9cc', lineColor: '#9a8f82', fontFamily: 'Cascadia Mono, monospace' } });
      mermaidReady = true;
    }
    let index = 0;
    for (const node of nodes) {
      const code = node.textContent ?? '';
      node.dataset.done = '1';
      if (!code.trim()) continue;
      try {
        const { svg } = await mermaid.render(`hl-mmd-${Date.now()}-${index++}`, code);
        node.innerHTML = svg;
        node.classList.add('hl-mermaid-ready');
        // The figure around the diagram is what opens the viewer, so it has to behave like a
        // button: reachable by Tab, described, and with the source kept for the viewer.
        const figure = node.closest<HTMLElement>('.md-mermaid');
        if (figure) {
          diagrams.set(figure, { svg, code });
          figure.classList.add('md-mermaid-interactive');
          figure.tabIndex = 0;
          figure.setAttribute('role', 'button');
          figure.setAttribute('aria-label', 'Diagram: open to zoom and pan');
        }
      } catch (error) {
        node.textContent = `diagram could not be drawn: ${error instanceof Error ? error.message : String(error)}`;
        node.classList.add('hl-mermaid-error');
      }
    }
  } catch {
    for (const node of nodes) node.dataset.done = '1';
  }
}

function openDiagram(figure: Element) {
  const diagram = diagrams.get(figure);
  if (diagram) viewer = diagram;
}

function onLink(event: MouseEvent) {
  const link = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[data-hl]');
  const target = link ? parseInternalHref(link.dataset.hl ?? '') : null;
  if (!target) return;
  event.preventDefault();
  if (sharedSession) {
    if (target.kind === 'session') sharedSession(target.id);
  } else {
    openInternal(target);
  }
}

function onClick(event: MouseEvent) {
  const figure = (event.target as HTMLElement | null)?.closest<Element>('.md-mermaid-interactive');
  if (figure) {
    event.preventDefault();
    openDiagram(figure);
    return;
  }
  const image = (event.target as HTMLElement | null)?.closest<HTMLImageElement>('img.hl-img');
  if (image && !image.closest('a')) {
    picture = { name: image.alt || 'image', src: image.src };
    return;
  }
  onLink(event);
}

/** A picture that is gone or was never there keeps its words. `error` does not bubble, hence the capture listener. */
function watchImages(node: HTMLDivElement) {
  const failed = (event: Event) => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement) || !image.classList.contains('hl-img')) return;
    const words = document.createElement('span');
    words.className = 'hl-img-alt';
    words.textContent = `${image.alt || 'Image'} (image not found)`;
    image.replaceWith(words);
  };
  node.addEventListener('error', failed, true);
  return { destroy: () => node.removeEventListener('error', failed, true) };
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const figure = (event.target as HTMLElement | null)?.closest<Element>('.md-mermaid-interactive');
  if (!figure) return;
  event.preventDefault();
  openDiagram(figure);
}

$effect(() => {
  const scopeId = store.scopeId;
  if (scopeId && !sharedSession) void fileNames.ensure(scopeId);
});

$effect(() => {
  if (drawn.seen.size > 0) void fileExists.ensure(fileContext, drawn.seen);
});

$effect(() => {
  const html = rendered;
  const seen = tail;
  // A chip follows its session: a rename, a new state or a session that vanished redraws the message's chips too.
  const sessions = store.app?.sessions;
  if (!host) return;
  drawReplyTime(host, seen);
  const timer = setTimeout(() => {
    if (!host) return;
    void drawMermaid(host);
    drawSessionChips(host);
  }, 30);
  void html;
  void sessions;
  return () => clearTimeout(timer);
});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class={`hl-prose ${history ? 'hl-prose-history ' : ''}${proseClass}`} bind:this={host} use:watchImages onclick={onClick} onkeydown={onKeyDown}>{@html rendered}</div>
{#if picture}
  <ImagePreview file={picture} onClose={() => (picture = null)} />
{/if}
{#if viewer}
  <DiagramViewer svg={viewer.svg} code={viewer.code} onClose={() => (viewer = null)} />
{/if}

<style>
  /* The placeholder a session chip is mounted into sits on the text baseline, like the chip: no extra line box, and the
     chip never breaks across lines while its label ellipsises. */
  :global(.hl-prose span[data-session-id]) { display: inline; }
  :global(.hl-prose span[data-session-id]:empty) { display: none; }
  /* A chip never widens the paragraph: in a narrow pane it takes the line and its label ellipsises instead of
     sticking out of the column (the composer has room for the 34ch the chip asks for; a reply pane may not). */
  :global(.hl-prose .hl-pref) { max-width: calc(100% - 2px); }

  /* An external link in an agent reply (only `agentLinks` renders emit `.hl-alink`): a small arrow after its text marks
     it as a link at rest, inside the anchor so it shares the click target and tooltip and stays with the last line when
     the label wraps. The full URL on hover comes from the tooltip (`data-tip` on the link). */
  :global(.hl-prose a.hl-alink::after) {
    content: '↗';
    display: inline-block;
    margin-left: .2em;
    font-size: .85em;
    line-height: 1;
    opacity: .85;
    text-decoration: none;
  }

  /* Inline code links keep their code styling while showing they are clickable. */
  :global(a.hl-filecode), :global(a.hl-urlcode) { text-decoration: none; }
  :global(a.hl-filecode code), :global(a.hl-urlcode code) { color: var(--accent); text-decoration: underline dotted; text-underline-offset: 3px; }
  :global(a.hl-filecode:hover code), :global(a.hl-urlcode:hover code) { text-decoration-style: solid; }
  :global(.hl-prose img.hl-img) { max-height: 420px; object-fit: contain; cursor: zoom-in; }
  :global(.hl-prose a img.hl-img) { cursor: pointer; }
  /* GitHub HTML: an image shows as its alt text, and an anchor with no link is not a link. */
  :global(.hl-prose .hl-img-alt) { color: var(--muted); }
  :global(.hl-prose a:not([href])) { color: inherit; text-decoration: none; cursor: inherit; }
  :global(.md-mermaid) { position: relative; display: block; margin: 8px 0; }
  :global(.md-mermaid-interactive) { cursor: zoom-in; }
  :global(.md-mermaid-interactive:focus-visible) { outline: 1px solid var(--info); outline-offset: 2px; }
  /* The hint is decoration; the figure's aria-label is what a screen reader announces. */
  :global(.md-mermaid-interactive::after) {
    content: 'Enlarge';
    position: absolute;
    top: 5px;
    right: 5px;
    padding: 0 5px;
    font: var(--type-micro)/15px var(--mono);
    color: var(--muted);
    background: color-mix(in srgb, var(--surface-sunken) 90%, transparent);
    border: 1px solid var(--border);
    opacity: 0;
    transition: opacity 0.12s;
    pointer-events: none;
  }
  :global(.md-mermaid-interactive:hover::after), :global(.md-mermaid-interactive:focus-visible::after) { opacity: 1; }

  :global(pre.hl-mermaid) { margin: 0; padding: 8px; border: 1px solid var(--border); background: var(--surface-sunken); overflow-x: auto; white-space: pre-wrap; font: var(--type-code)/1.5 var(--mono); color: var(--muted); }
  :global(pre.hl-mermaid.hl-mermaid-ready) { background: transparent; border-color: transparent; padding: 0; }
  :global(.hl-mermaid svg) { max-width: 100%; height: auto; }
  /* In the session history a diagram is the prose's content, not a panel: narrower than the pane it centres like the text. */
  :global(.hl-prose-history .hl-mermaid svg) { display: block; margin-inline: auto; }
  :global(.hl-mermaid-error) { color: var(--error); font: var(--type-hint) var(--sans); white-space: pre-wrap; }
</style>
