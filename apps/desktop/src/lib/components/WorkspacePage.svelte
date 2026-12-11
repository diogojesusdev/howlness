<script lang="ts">
import Chip from '../ui/Chip.svelte';
import Card from '../ui/Card.svelte';
import { readSize, writeSize } from '../layout';
import CollapseToggle from '../ui/CollapseToggle.svelte';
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
          <CollapseToggle variant="strip" side="left" collapsed label="repos and folders panel" title="Workspaces"
            onToggle={(next) => setCollapsed(next)} />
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
        <Card variant="empty">
          <h2>Add a repo or a folder</h2>
          <p>Sessions run inside a repo or folder you add on the left. For a session that belongs to no repo or folder, use <strong>+ New</strong>: it runs in the app's own Scratch folder.</p>
          <div class="hl-keys">
            <Chip><Icon name="plus" size={12} />Add a repo or folder</Chip>
            <Chip><Icon name="plus" size={12} />New</Chip>
          </div>
        </Card>
      </div>
    {/if}
  </section>
</div>
