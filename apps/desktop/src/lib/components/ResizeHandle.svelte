<script lang="ts">
/**
 * A draggable divider between two panels. Vertical dividers change a width
 * measured from the left edge; horizontal dividers change a height measured from
 * the top edge, or from the bottom edge with `invert` (a panel anchored to the
 * bottom grows when the divider is dragged up).
 */
let {
  orientation = 'vertical',
  value,
  min,
  max,
  step = 16,
  invert = false,
  label,
  class: extra = '',
  onchange,
}: {
  orientation?: 'vertical' | 'horizontal';
  value: number;
  min: number;
  max: number;
  /** Keyboard arrow step, in pixels. */
  step?: number;
  invert?: boolean;
  label: string;
  class?: string;
  onchange: (value: number) => void;
} = $props();

let el: HTMLElement | undefined = $state();
let dragging = $state(false);
const REACH = 56;
let frame = 0;

// Proximity: distance from the pointer to the divider drives --prox (0 far, 1 on it).
$effect(() => {
  const node = el;
  if (!node) return;
  const near = (event: PointerEvent): void => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const r = node.getBoundingClientRect();
      const dx = Math.max(r.left - event.clientX, 0, event.clientX - r.right);
      const dy = Math.max(r.top - event.clientY, 0, event.clientY - r.bottom);
      const d = Math.hypot(dx, dy);
      node.style.setProperty('--prox', dragging ? '1' : String(Math.max(0, 1 - d / REACH).toFixed(2)));
    });
  };
  window.addEventListener('pointermove', near, { passive: true });
  return () => {
    window.removeEventListener('pointermove', near);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };
});


let start = 0;
let from = 0;

function clamp(next: number): number {
  return Math.min(max, Math.max(min, Math.round(next)));
}

function down(event: PointerEvent): void {
  if (event.button !== 0) return;
  event.preventDefault();
  dragging = true;
  start = orientation === 'vertical' ? event.clientX : event.clientY;
  from = value;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  document.body.classList.add('ws-resizing');
  document.body.classList.toggle('ws-resizing-row', orientation === 'horizontal');
}

function move(event: PointerEvent): void {
  if (!dragging) return;
  const at = orientation === 'vertical' ? event.clientX : event.clientY;
  const delta = (at - start) * (invert ? -1 : 1);
  onchange(clamp(from + delta));
}

function up(): void {
  if (!dragging) return;
  dragging = false;
  document.body.classList.remove('ws-resizing', 'ws-resizing-row');
}

function key(event: KeyboardEvent): void {
  const grow = orientation === 'vertical'
    ? event.key === 'ArrowRight' ? true : event.key === 'ArrowLeft' ? false : null
    : event.key === 'ArrowDown' ? true : event.key === 'ArrowUp' ? false : null;
  if (grow === null) return;
  event.preventDefault();
  const delta = (grow ? step : -step) * (invert ? -1 : 1);
  onchange(clamp(value + delta));
}
</script>

<!-- A separator is a control here: it takes focus and arrow keys, so tabindex and pointer handlers are intentional. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div bind:this={el} class={`ws-divider ws-resize is-${orientation} ${extra}`}
  role="separator" tabindex="0"
  aria-label={label}
  aria-orientation={orientation}
  aria-valuenow={Math.round(value)} aria-valuemin={min} aria-valuemax={max}
  onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}
  onkeydown={key}></div>
