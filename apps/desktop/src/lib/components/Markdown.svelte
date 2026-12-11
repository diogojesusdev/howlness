<script lang="ts">
import { parseInternalHref } from '../internalLinks';
import { openInternal } from '../openInternal';
import { renderMarkdown } from '../markdown';
import { store } from '../store.svelte';

let { text = '', proseClass = '', streaming = false }: { text?: string; proseClass?: string; streaming?: boolean } = $props();

let host = $state<HTMLDivElement | undefined>();
let chips = $derived({ change: store.session(store.sessionId ?? '')?.openspec?.change ?? null, jiraBase: store.app?.settings.jiraBaseUrl ?? null });
let rendered = $derived(renderMarkdown(text, { highlight: !streaming, chips }));
let mermaidReady = false;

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
      } catch (error) {
        node.textContent = `diagram could not be drawn: ${error instanceof Error ? error.message : String(error)}`;
        node.classList.add('hl-mermaid-error');
      }
    }
  } catch {
    for (const node of nodes) node.dataset.done = '1';
  }
}

function onLink(event: MouseEvent) {
  const link = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[data-hl]');
  const target = link ? parseInternalHref(link.dataset.hl ?? '') : null;
  if (!target) return;
  event.preventDefault();
  openInternal(target);
}

$effect(() => {
  const html = rendered;
  if (!host) return;
  const timer = setTimeout(() => { if (host) void drawMermaid(host); }, 30);
  void html;
  return () => clearTimeout(timer);
});
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class={`hl-prose ${proseClass}`} bind:this={host} onclick={onLink}>{@html rendered}</div>

<style>
  :global(.hl-mermaid) { margin: 8px 0; padding: 8px; border: 1px solid var(--border); background: #17140f; overflow-x: auto; }
  :global(pre.hl-mermaid) { white-space: pre-wrap; font: 11.5px/1.5 var(--mono); color: var(--muted); }
  :global(.hl-mermaid-ready) { background: transparent; border-color: transparent; padding: 0; }
  :global(.hl-mermaid svg) { max-width: 100%; height: auto; }
  :global(.hl-mermaid-error) { color: var(--error); font: 11px var(--mono); white-space: pre-wrap; }
</style>
