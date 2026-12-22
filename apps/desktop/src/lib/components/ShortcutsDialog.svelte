<script lang="ts">
/** The "?" sheet: every keyboard shortcut, from the one list in `shortcuts.ts`. */
import Dialog from '../ui/Dialog.svelte';
import { overlays } from '../overlays.svelte';
import { SHORTCUTS } from '../shortcuts';
</script>

<Dialog title="Keyboard shortcuts" icon="keyboard" width={520} onclose={() => (overlays.shortcuts = false)}>
  <div class="keys">
    {#each SHORTCUTS as group (group.group)}
      <h3>{group.group}</h3>
      <dl>
        {#each group.items as item (item.keys)}<dt><kbd>{item.keys}</kbd></dt><dd>{item.does}</dd>{/each}
      </dl>
    {/each}
  </div>
</Dialog>

<style>
  .keys { display: grid; gap: 6px; }
  h3 { margin: 8px 0 0; color: var(--muted); font-size: var(--type-hint); font-weight: 600; }
  h3:first-child { margin-top: 0; }
  dl { display: grid; grid-template-columns: 120px minmax(0, 1fr); gap: 6px 12px; margin: 0; align-items: baseline; }
  dt, dd { margin: 0; font-size: var(--type-control); }
</style>
