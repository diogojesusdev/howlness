<script lang="ts">
/** A Copilot-style mark (a rounded visor face). lucide ships no brand icons, so this takes the props `Icon.svelte` gives a lucide glyph. */
let {
  size = 14,
  class: extra = '',
  role,
  'aria-label': ariaLabel,
  'aria-hidden': ariaHidden,
}: {
  size?: number | string;
  strokeWidth?: number | string;
  class?: string;
  role?: 'img' | undefined;
  'aria-label'?: string;
  'aria-hidden'?: 'true' | undefined;
} = $props();
</script>

<svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
  stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={extra} {role} aria-label={ariaLabel} aria-hidden={ariaHidden}>
  <path d="M6 9.5C6 6.5 8.5 4 12 4s6 2.5 6 5.5V13c0 3.9-2.7 7-6 7s-6-3.1-6-7Z" />
  <path d="M3 12v3M21 12v3" />
  <path d="M9.5 12v2M14.5 12v2" />
</svg>
