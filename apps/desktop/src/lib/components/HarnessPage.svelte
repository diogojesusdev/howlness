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
          <p>Sessions run inside a repo or folder you add on the left. For a session that belongs to no repo or folder, use <strong>+ New</strong>: it runs in the app's own Scratch folder.</p>
          <div class="hl-keys">
            <span class="hl-chip"><Icon name="plus" size={12} />Add a repo or folder</span>
            <span class="hl-chip"><Icon name="plus" size={12} />New</span>
          </div>
        </div>
      </div>
    {/if}
  </section>
</div>
