<script lang="ts">
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import ScopePage from './ScopePage.svelte';
import ScopeRail from './ScopeRail.svelte';

const scope = $derived(store.activeScope);
</script>

<div class="hl-view">
  <section class="hz-layout" style="height:100%" aria-label="Harness">
    <div class="ws-rail hz-rail">
      <ScopeRail />
    </div>
    <div class="ws-divider"></div>
    {#if scope}
      {#key scope.id}
        <ScopePage />
      {/key}
    {:else}
      <div class="hl-empty">
        <div class="hl-empty-card">
          <h2>Add a repo or a folder</h2>
          <p>Sessions run inside a repo or folder you add on the left. Use <strong>Quick</strong> to start in the app's own Scratch folder with nothing to configure.</p>
          <div class="hl-keys">
            <span class="hl-chip"><Icon name="plus" size={12} />Add</span>
            <span class="hl-chip"><Icon name="zap" size={12} />Quick</span>
          </div>
        </div>
      </div>
    {/if}
  </section>
</div>
