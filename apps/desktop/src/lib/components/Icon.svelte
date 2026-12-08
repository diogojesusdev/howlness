<script lang="ts">
/**
 * Renders one glyph from the app's icon vocabulary (`lib/icons.ts`), at the size and
 * weight the rest of the UI expects. Decorative by default; pass `label` only when
 * the icon itself carries the meaning (an icon-only control).
 */
import { ICONS, type IconName } from '../icons';

let {
  name,
  size = 14,
  stroke = 1.75,
  class: extra = '',
  label,
}: {
  name: IconName;
  /** Pixel box of the glyph; 12–14 next to labels, 15–16 beside headings. */
  size?: number;
  /** Stroke weight. 1.75 sits next to 12–13px text; 2 for a lone icon button. */
  stroke?: number;
  class?: string;
  /** Accessible name. Leave it out when visible text already says the same thing. */
  label?: string;
} = $props();

const Glyph = $derived(ICONS[name]);
</script>

<Glyph
  {size}
  strokeWidth={stroke}
  class={`hl-ico ${extra}`}
  role={label ? 'img' : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : 'true'}
/>
