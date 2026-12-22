<script lang="ts">
import { ACTIONS, type ActionName } from '../actions';
/**
 * An icon-only action. `label` is REQUIRED: it becomes both the tooltip and the accessible name, so an icon
 * button can never ship without saying what it does. Use it for utility actions (open in Explorer / VS Code /
 * GitHub, copy, refresh, close, delete). Renders a link when `href` is given.
 */
import type { Snippet } from 'svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import type { IconName } from '../icons';

let {
  icon: ownIcon,
  action,
  label,
  title: tip,
  size = 'sm',
  href,
  download,
  disabled = false,
  busy = false,
  active,
  bare = false,
  quiet = false,
  pressed,
  expanded,
  immediate = false,
  class: extra = '',
  onclick,
  children,
  ...rest
}: {
  /** Required unless `action` names one. */
  icon?: IconName;
  /** What it does, from `lib/actions.ts`: gives the icon. Prefer it to `icon`. */
  action?: ActionName;
  /** Tooltip and aria-label. Say what the action does: "Open in VS Code", not "VS Code". */
  label: string;
  /** `sm` is the compact toolbar size (26px), `md` the header size (30px). */
  size?: 'sm' | 'md';
  href?: string;
  download?: string;
  disabled?: boolean;
  /** Swaps the icon for a spinner and disables the button. */
  busy?: boolean;
  /** Highlighted "on" state (a toggle that is on). */
  active?: boolean;
  /**
   * No box: a muted glyph that only takes its hover look, for an action that belongs to the thing beside it (a
   * message's quote and details, revealed by the row's own hover). Keep the label: it is still the tooltip.
   */
  bare?: boolean;
  /** No outline at rest (the box comes back on hover and focus), at the normal size. For header and sidebar chrome. */
  quiet?: boolean;
  /** Sets aria-pressed for toggle buttons. */
  pressed?: boolean;
  expanded?: boolean;
  /** Show the tip at once instead of after the app's 350 ms: for dense screens of small targets (a graph). */
  immediate?: boolean;
  class?: string;
  onclick?: (event: MouseEvent) => void;
  /** Extra content after the icon (rare: a count badge). */
  children?: Snippet;
  /** Anything else (data-*, id, style…) goes straight to the element. */
  [key: string]: unknown;
} = $props();

const cls = $derived(`${size === 'md' ? 'ws-btn-small' : 'ws-btn-tiny'} ws-btn-icon ${active ? 'on' : ''} ${bare ? 'ws-btn-bare' : ''} ${quiet ? 'ws-btn-quiet' : ''} ${busy ? 'is-busy' : ''} ${extra}`.trim());
const icon = $derived<IconName>(ownIcon ?? (action ? ACTIONS[action].icon : 'circle-help'));
const px = $derived(size === 'md' ? 14 : 13);
/** Applied as a spread, so a caller's own `data-tip-immediate` cannot end up on the element twice. */
const immediateAttr = $derived(immediate ? { 'data-tip-immediate': '' } : {});
</script>

{#if href}
  <a {...rest} {...immediateAttr} class={cls} {href} {download} data-tip={tip ?? label} aria-label={label} {onclick}>
    <Icon name={icon} size={px} />{@render children?.()}
  </a>
{:else}
  <button {...rest} {...immediateAttr} type="button" class={cls} data-tip={tip ?? label} aria-label={label} disabled={disabled || busy}
    aria-pressed={pressed} aria-expanded={expanded} {onclick}>
    {#if busy}<Spinner size={px - 2} />{:else}<Icon name={icon} size={px} />{/if}{@render children?.()}
  </button>
{/if}
