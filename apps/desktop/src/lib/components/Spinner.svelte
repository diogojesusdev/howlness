<script lang="ts">
/**
 * The one waiting indicator: an amber ring that turns. Put it inside the control
 * that started the work (a button keeps its label, so nothing jumps), or next to
 * a line of text that is waiting on the engine.
 */
let {
  size = 11,
  label,
}: {
  /** Pixel box. 11 inside text, 9–10 inside a small button, 20–24 for a whole panel. */
  size?: number;
  /** Accessible name; the caller usually announces the wait in text instead. */
  label?: string;
} = $props();

const stroke = $derived(size <= 9 ? 1.5 : size >= 18 ? 2.5 : 2);
</script>

<span
  class="ws-spinner"
  style={`width:${size}px;height:${size}px;border-width:${stroke}px`}
  role={label ? 'status' : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : 'true'}
></span>
