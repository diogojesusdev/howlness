<script lang="ts">
/** The Jira mark: a diamond of two chevrons (the shape of the Atlassian Jira logo). lucide ships no brand icons, so
 *  this takes the props `Icon.svelte` gives a lucide glyph. */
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

<svg
  xmlns="http://www.w3.org/2000/svg"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="currentColor"
  class={extra}
  {role}
  aria-label={ariaLabel}
  aria-hidden={ariaHidden}
>
  <path d="M12 1 23 12h-6.3L12 7.3 7.3 12H1L12 1Z" />
  <path d="M12 23 1 12h6.3L12 16.7 16.7 12H23L12 23Z" />
  <path d="M12 9 15 12 12 15 9 12 12 9Z" />
</svg>
