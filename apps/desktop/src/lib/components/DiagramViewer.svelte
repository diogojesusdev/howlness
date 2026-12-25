<script lang="ts">
/**
 * One diagram, full window, with pan and zoom. A wide diagram is unreadable at the message's
 * width, so this shows it at its own size instead: the wheel zooms around the pointer, dragging
 * pans, the buttons zoom and refit, and Escape or a click on the dark backdrop closes it. It is
 * mounted by its owner (`Markdown.svelte`, like `ImagePreview`) and only exists while a diagram is
 * open, so no page keeps a dialog around.
 */
import { untrack } from 'svelte';
import { fitView, svgSize, zoomAt, FITTED, type DiagramView, type Size } from '../diagramZoom';
import { chatStore } from '../store.svelte';
const store = chatStore();
import IconButton from '../ui/IconButton.svelte';

let { svg, code, onClose }: { svg: string; code: string; onClose: () => void } = $props();

let shell = $state<HTMLDivElement | undefined>();
let stage = $state<HTMLDivElement | undefined>();
let sheet = $state<HTMLDivElement | undefined>();
let view = $state<DiagramView>({ ...FITTED });
/** The diagram's own pixel size; `svgSize` reads it from the viewBox, the fallback measures the SVG. */
const size = $derived(svgSize(svg));
let measured = $state<Size | null>(null);
const own = $derived(size ?? measured);

/** The pointer drag in progress, in stage coordinates. */
let drag: { pointerId: number; startX: number; startY: number; originX: number; originY: number } | null = null;

$effect(() => {
  if (!sheet || size || measured) return;
  const rect = sheet.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) measured = { width: rect.width, height: rect.height };
});

// Open fitted: the whole diagram on screen, then zoom in from there.
$effect(() => {
  const element = stage;
  const diagram = own;
  if (!element || !diagram) return;
  view = fitView(diagram, { width: element.clientWidth, height: element.clientHeight });
});

$effect(() => {
  const openedFrom = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  // Reading the binding outside untrack() would re-run this effect when it lands, and the focus to
  // give back would then be the close button.
  untrack(() => shell?.querySelector<HTMLButtonElement>('.mdx-close')?.focus());

  const keydown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      zoomBy(1.2);
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      zoomBy(1 / 1.2);
    } else if (event.key === '0') {
      event.preventDefault();
      fit();
    }
  };
  const mousedown = (event: MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('.mdx-panel')) return;
    onClose();
  };
  document.addEventListener('keydown', keydown, true);
  document.addEventListener('mousedown', mousedown);
  return () => {
    document.removeEventListener('keydown', keydown, true);
    document.removeEventListener('mousedown', mousedown);
    openedFrom?.focus();
  };
});

function zoomBy(factor: number) {
  const element = stage;
  if (!element) return;
  view = zoomAt(view, factor, element.clientWidth / 2, element.clientHeight / 2);
}

function fit() {
  const element = stage;
  const diagram = own;
  if (!element || !diagram) return;
  view = fitView(diagram, { width: element.clientWidth, height: element.clientHeight });
}

function onWheel(event: WheelEvent) {
  const element = stage;
  if (!element) return;
  event.preventDefault();
  // A wheel notch is ~100 pixels, a line is ~16, a page is most of the stage.
  const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * 400 : event.deltaY;
  const rect = element.getBoundingClientRect();
  view = zoomAt(view, Math.exp(-delta * 0.0015), event.clientX - rect.left, event.clientY - rect.top);
}

function onPointerDown(event: PointerEvent) {
  const element = stage;
  if (!element || event.button !== 0) return;
  drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, originX: view.x, originY: view.y };
  // A pointer that is already gone (a synthetic event, or a pen lifted mid-press) cannot be captured.
  try { element.setPointerCapture(event.pointerId); } catch { /* pan without capture */ }
  event.preventDefault();
}

function onPointerMove(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  view = {
    scale: view.scale,
    x: drag.originX + (event.clientX - drag.startX),
    y: drag.originY + (event.clientY - drag.startY),
  };
}

function onPointerUp(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  try { stage?.releasePointerCapture(event.pointerId); } catch { /* it was never captured */ }
  drag = null;
}

async function copySource() {
  try {
    await navigator.clipboard.writeText(code);
    store.toast('info', 'Diagram source copied');
  } catch {
    store.toast('warn', 'The clipboard is not available here');
  }
}
</script>

<div class="mdx-shell" bind:this={shell} role="dialog" aria-modal="true" aria-label="Diagram viewer">
  <div class="mdx-panel">
    <div class="mdx-bar">
      <span class="mdx-title">Diagram</span>
      <span class="mdx-hint">Wheel zooms, drag pans</span>
      <div class="mdx-tools">
        <IconButton icon="zoom-out" label="Zoom out" onclick={() => zoomBy(1 / 1.2)} />
        <span class="mdx-zoom" aria-live="off">{Math.round(view.scale * 100)}%</span>
        <IconButton icon="zoom-in" label="Zoom in" onclick={() => zoomBy(1.2)} />
        <IconButton icon="maximize-2" label="Fit to window" onclick={fit} />
        <IconButton action="copy" label="Copy Mermaid source" onclick={copySource} />
        <IconButton class="mdx-close" action="close" label="Close (Esc)" onclick={onClose} />
      </div>
    </div>
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="mdx-stage" bind:this={stage} onwheel={onWheel}
      onpointerdown={onPointerDown} onpointermove={onPointerMove} onpointerup={onPointerUp} onpointercancel={onPointerUp}>
      <div class="mdx-sheet" bind:this={sheet}
        style:width={own ? `${own.width}px` : null}
        style:height={own ? `${own.height}px` : null}
        style:transform={`translate(${view.x}px, ${view.y}px) scale(${view.scale})`}>
        {@html svg}
      </div>
    </div>
  </div>
</div>

<style>
  .mdx-shell {
    position: fixed;
    inset: 0;
    z-index: 150;
    display: grid;
    padding: 2.5vh 2.5vw;
    background: rgba(8, 6, 5, 0.88);
    backdrop-filter: blur(2px);
  }

  .mdx-panel {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    min-width: 0;
    min-height: 0;
    border: 1px solid var(--border-strong);
    background: var(--surface-deep);
    box-shadow: 0 20px 60px color-mix(in srgb, var(--black) 60%, transparent);
  }

  .mdx-bar {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 5px 8px 5px 12px;
    border-bottom: 1px solid var(--border);
    background: var(--surface-panel);
  }

  .mdx-title {
    font-size: var(--type-hint);
    font-weight: 700;
    color: var(--primary);
  }

  .mdx-hint { font-size: var(--type-hint); color: var(--faint); }

  .mdx-tools { display: flex; align-items: center; gap: 3px; margin-left: auto; }

  .mdx-zoom { min-width: 46px; text-align: center; font: var(--type-code) var(--mono); color: var(--muted); }

  .mdx-stage {
    position: relative;
    overflow: hidden;
    background: var(--bg);
    cursor: grab;
    touch-action: none;
  }

  .mdx-stage:active { cursor: grabbing; }

  .mdx-sheet { position: absolute; top: 0; left: 0; transform-origin: 0 0; will-change: transform; }

  /* mermaid sizes its SVG for a message (`max-width`); here the sheet owns the size. */
  :global(.mdx-sheet > svg) { display: block; width: 100%; height: 100%; max-width: none !important; }

  @media (max-width: 720px) {
    .mdx-hint { display: none; }
  }
</style>
