<script lang="ts" module>
import MenuItem from '../ui/MenuItem.svelte';
import Menu from '../ui/Menu.svelte';
import IconButton from '../ui/IconButton.svelte';
import Icon from '../components/Icon.svelte';
import type { IconName } from '../icons';
  export interface StepMenuItem {
    label: string;
    /** The little icon before the label (an emoji or a symbol). */
    icon?: string | null;
    /** The app's own icon instead of the emoji, for a stage the rest of the app already draws with one. */
    iconName?: IconName | null;
    hint?: string | null;
    disabled?: boolean;
    /** The tooltip, e.g. the reason the item cannot be used. */
    title?: string;
    run: () => void;
  }
</script>

<script lang="ts">
import { floating } from '../ui/floating';

/**
 * A "⋯" button with a small menu under it, as the legacy tool's step menus:
 * the other actions of a step, each with a hint on its right ("again",
 * "working", why it cannot start). Closes on a click elsewhere or Escape.
 * The menu is lifted to the body by `floating`: the progress column scrolls, and
 * its `overflow` would otherwise cut the menu off at the column's edges.
 */
let { label, items }: { label: string; items: StepMenuItem[] } = $props();

let open = $state(false);

function pick(item: StepMenuItem) {
  open = false;
  item.run();
}
</script>

<svelte:window
  onclick={(event) => {
    // The menu lives on the body while open (see `floating`), outside this span: test its own class too.
    if (open && !(event.target as HTMLElement | null)?.closest('.os-step-menu, .os-step-layer')) open = false;
  }}
  onkeydown={(event) => { if (open && event.key === 'Escape') open = false; }} />

<span class="ws-head-menu os-step-menu">
  <IconButton quiet icon="more" {label} aria-haspopup="menu" expanded={open} onclick={() => (open = !open)} />
  {#if open}
    <div class="os-step-layer" use:floating={{ align: 'end', maxHeight: 320 }}>
      <Menu class="os-step-pop">
        {#each items as item (item.label)}
          <MenuItem disabled={item.disabled} title={item.title} onclick={() => pick(item)}>
            <span class="os-step-ico" aria-hidden="true">{#if item.iconName}<Icon name={item.iconName} size={12} />{:else if item.icon}{item.icon}{:else}<Icon name="play" size={12} />{/if}</span>
            <span>{item.label}</span>
            {#if item.hint}<span class="grow ws-faint small os-step-hint">{item.hint}</span>{/if}
          </MenuItem>
        {/each}
      </Menu>
    </div>
  {/if}
</span>

<style>
  .os-step-menu { flex: none; }
  /* The lifted popup: `floating` sets its fixed position and caps its height here, so this is what scrolls. */
  .os-step-layer { position: fixed; z-index: 1000; min-width: 210px; max-width: min(340px, calc(100vw - 16px)); overflow-y: auto; }
  :global(.os-step-layer .os-step-pop) { position: static; right: auto; top: auto; min-width: 0; margin: 0; padding: 3px; }
  :global(.os-step-pop .ws-menu-item) { padding: 6px 9px; font-size: var(--type-hint); gap: 7px; }
  .os-step-ico { width: 16px; text-align: center; flex: none; }
  .os-step-hint { text-align: right; white-space: nowrap; }
</style>
