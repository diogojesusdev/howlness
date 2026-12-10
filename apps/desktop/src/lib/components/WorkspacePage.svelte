<script lang="ts">
import { readSize, writeSize } from '../layout';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import ResizeHandle from './ResizeHandle.svelte';
import ScopePage from './ScopePage.svelte';
import ScopeRail from './ScopeRail.svelte';

const scope = $derived(store.activeScope);
let railWidth = $state(readSize('rail', 300, 200, 560));
/** The repos and folders panel folded into a narrow strip; remembered across restarts. */
let collapsed = $state(readSize('railCollapsed', 0, 0, 1) === 1);

function setCollapsed(next: boolean) {
  collapsed = next;
  writeSize('railCollapsed', next ? 1 : 0);
}
</script>

<div class="hl-view">
  <section class="hz-layout" class:rail-collapsed={collapsed} style={`height:100%;--rail-width:${railWidth}px`} aria-label="Workspace">
    <div class="ws-rail hz-rail">
      {#if collapsed}
        <div class="hz-strip">
          <button type="button" class="hz-strip-btn" title="Show the repos and folders panel" aria-label="Show the repos and folders panel"
            aria-expanded="false" onclick={() => setCollapsed(false)}>
            <span aria-hidden="true">»</span>
            <span class="hz-strip-label">Repos &amp; folders</span>
          </button>
        </div>
      {:else}
        <ScopeRail onCollapse={() => setCollapsed(true)} />
      {/if}
    </div>
    {#if collapsed}
      <div class="ws-divider" aria-hidden="true"></div>
    {:else}
      <ResizeHandle value={railWidth} min={200} max={560} label="Resize the repos and folders panel"
        onchange={(value) => { railWidth = value; writeSize('rail', value); }} />
    {/if}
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
