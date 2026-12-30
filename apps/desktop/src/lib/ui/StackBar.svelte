<script lang="ts">
/**
 * One bar cut into parts: what a total is made of. `share` (0 to 1) is how long it is next to the others in its list.
 * The parts show no words, so the bar needs a legend near it; hovering names every part with its value.
 */
let { parts, share = 1, size = 'md', format, label, class: extra = '' }: {
  parts: readonly { value: number; label: string; color: string }[];
  share?: number;
  size?: 'sm' | 'md';
  format: (value: number) => string;
  /** What the bar is about, for assistive technology and as the first line of the tip. */
  label: string;
  class?: string;
} = $props();

const all = $derived(parts.reduce((sum, part) => sum + part.value, 0));
const shown = $derived(parts.filter((part) => part.value > 0));
const tip = $derived([label, ...shown.map((part) => `${part.label}: ${format(part.value)} (${Math.round((part.value / all) * 100)}%)`)].join('\n'));
</script>

<div class={`hl-stack hl-stack-${size} ${extra}`.trim()} role="img" aria-label={tip.replaceAll('\n', ', ')} data-tip={tip}
  style:width={`${Math.max(0.5, Math.min(1, share) * 100)}%`}>
  {#each shown as part (part.label)}<i style:flex-grow={part.value / all} style:background={part.color}></i>{/each}
</div>

<style>
  .hl-stack { display: flex; gap: 1px; height: 14px; min-width: 4px; }
  .hl-stack-sm { height: 8px; }
  .hl-stack i { flex: 0 1 0; min-width: 1px; }
</style>
