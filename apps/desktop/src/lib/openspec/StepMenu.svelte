<script lang="ts" module>
import MenuItem from '../ui/MenuItem.svelte';
import Menu from '../ui/Menu.svelte';
import Button from '../ui/Button.svelte';
  export interface StepMenuItem {
    label: string;
    /** The little icon before the label (an emoji or a symbol). */
    icon?: string | null;
    hint?: string | null;
    disabled?: boolean;
    /** The tooltip, e.g. the reason the item cannot be used. */
    title?: string;
    run: () => void;
  }
</script>

<script lang="ts">
import Icon from '../components/Icon.svelte';

/**
 * A "⋯" button with a small menu under it, as MAI Workstation's step menus:
 * the other actions of a step, each with a hint on its right ("again",
 * "working", why it cannot start). Closes on a click elsewhere or Escape.
 */
let { label, items }: { label: string; items: StepMenuItem[] } = $props();

let open = $state(false);
let root = $state<HTMLElement | null>(null);

function pick(item: StepMenuItem) {
  open = false;
  item.run();
}
</script>

<svelte:window
  onclick={(event) => { if (open && root && !root.contains(event.target as Node)) open = false; }}
  onkeydown={(event) => { if (open && event.key === 'Escape') open = false; }} />

<span class="ws-head-menu os-step-menu" bind:this={root}>
  <Button size="sm" class="ws-step-more" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onclick={() => (open = !open)}>
    <Icon name="more" size={14} stroke={2} />
  </Button>
  {#if open}
    <Menu class="os-step-pop">
      {#each items as item (item.label)}
        <MenuItem disabled={item.disabled} title={item.title} onclick={() => pick(item)}>
          <span class="os-step-ico" aria-hidden="true">{item.icon ?? '▶'}</span>
          <span>{item.label}</span>
          {#if item.hint}<span class="grow ws-faint small os-step-hint">{item.hint}</span>{/if}
        </MenuItem>
      {/each}
    </Menu>
  {/if}
</span>

<style>
  .os-step-menu { flex: none; }
  :global(.os-step-pop) { min-width: 210px; padding: 3px; }
  :global(.os-step-pop .ws-menu-item) { padding: 6px 9px; font-size: 12.5px; gap: 7px; }
  .os-step-ico { width: 16px; text-align: center; flex: none; }
  .os-step-hint { text-align: right; white-space: nowrap; }
</style>
