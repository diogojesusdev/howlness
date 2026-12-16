<script lang="ts">
import { parseInternalHref } from '../internalLinks';
import { fileNames } from '../fileNames.svelte';
import { openInternal } from '../openInternal';
import { renderMarkdown } from '../markdown';
import { store } from '../store.svelte';
import DiagramViewer from './DiagramViewer.svelte';

let { text = '', proseClass = '', streaming = false, github = false }: { text?: string; proseClass?: string; streaming?: boolean; github?: boolean } = $props();

let host = $state<HTMLDivElement | undefined>();
// Two primitives, not one freshly built object per store change: `chips` used to be a new object on every session
// list update, so every message on screen re-rendered — and re-parsed and re-sanitised — while a turn streamed.
const change = $derived(store.changeOfSession(store.sessionId));
const jiraBase = $derived(store.app?.settings.jiraBaseUrl ?? null);
// A bare file name (`PromptEditor.svelte`) becomes a link once the scope's file names are known; that read is what
// makes the message render again with them.
const names = $derived(fileNames.lookup(store.scopeId));
let rendered = $derived(renderMarkdown(text, { highlight: !streaming, chips: { change, jiraBase }, github, fileNames: names }));
let mermaidReady = false;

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
  openInternal(target);
}

function onClick(event: MouseEvent) {
  const figure = (event.target as HTMLElement | null)?.closest<Element>('.md-mermaid-interactive');
  if (figure) {
    event.preventDefault();
    openDiagram(figure);
    return;
  }
  onLink(event);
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
  if (scopeId) void fileNames.ensure(scopeId);
});

$effect(() => {
  const html = rendered;
  if (!host) return;
  const timer = setTimeout(() => { if (host) void drawMermaid(host); }, 30);
  void html;
  return () => clearTimeout(timer);
});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class={`hl-prose ${proseClass}`} bind:this={host} onclick={onClick} onkeydown={onKeyDown}>{@html rendered}</div>
{#if viewer}
  <DiagramViewer svg={viewer.svg} code={viewer.code} onClose={() => (viewer = null)} />
{/if}

<style>
  /* Inline code links keep their code styling while showing they are clickable. */
  :global(a.hl-filecode), :global(a.hl-urlcode) { text-decoration: none; }
  :global(a.hl-filecode code), :global(a.hl-urlcode code) { color: var(--accent); text-decoration: underline dotted; text-underline-offset: 3px; }
  :global(a.hl-filecode:hover code), :global(a.hl-urlcode:hover code) { text-decoration-style: solid; }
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
    font: 10px/15px var(--mono);
    color: var(--muted);
    background: color-mix(in srgb, var(--surface-sunken) 90%, transparent);
    border: 1px solid var(--border);
    opacity: 0;
    transition: opacity 0.12s;
    pointer-events: none;
  }
  :global(.md-mermaid-interactive:hover::after), :global(.md-mermaid-interactive:focus-visible::after) { opacity: 1; }

  :global(pre.hl-mermaid) { margin: 0; padding: 8px; border: 1px solid var(--border); background: var(--surface-sunken); overflow-x: auto; white-space: pre-wrap; font: 11.5px/1.5 var(--mono); color: var(--muted); }
  :global(.hl-mermaid-ready) { background: transparent; border-color: transparent; padding: 0; }
  :global(.hl-mermaid svg) { max-width: 100%; height: auto; }
  :global(.hl-mermaid-error) { color: var(--error); font: 11px var(--mono); white-space: pre-wrap; }
</style>
