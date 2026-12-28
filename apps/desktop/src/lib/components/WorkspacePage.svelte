<script lang="ts">
import Chip from '../ui/Chip.svelte';
import Card from '../ui/Card.svelte';
import { readSize, writeSize } from '../layout';
import CollapseToggle from '../ui/CollapseToggle.svelte';
import { store } from '../store.svelte';
import { view } from '../view.svelte';
import { nextAttended, type WindowActivity } from '../sessionsSeen';
import { untrack } from 'svelte';
import Icon from './Icon.svelte';
import ResizeHandle from './ResizeHandle.svelte';
import ScopePage from './ScopePage.svelte';
import ScopeRail from './ScopeRail.svelte';
import SharedChat from './SharedChat.svelte';
import { sharedView } from '../sharedView.svelte';

const scope = $derived(store.activeScope);
let railWidth = $state(readSize('rail', 300, 200, 560));
/** The repos and folders panel folded into a narrow strip; remembered across restarts. */
let collapsed = $state(readSize('railCollapsed', 0, 0, 1) === 1);

function setCollapsed(next: boolean) {
  collapsed = next;
  writeSize('railCollapsed', next ? 1 : 0);
}

/** The open session, and when its last turn ended (null until it is loaded and has finished one). */
const openSessionId = $derived(store.sessionId);
const openTurnEnd = $derived(store.session(store.sessionId)?.lastTurnEndedAt ?? null);

// The conversation on screen has been read: opening a finished session marks its turn read, and a turn that ends
// while it is open is read as it happens. One effect here keeps every rail and card mark in step; it only runs when
// the session or its last turn changes, so marking the open session unread by hand stays that way.
// "Looking" also means the window is in front: a turn that ends while the user is in another app stays unread until
// they come back. The window's own focus, blur and visibility events say whether it is; a visible window starts out
// attended because a reloaded one never loses focus (no focus event follows to undo a wrong `document.hasFocus()`).
let attended = $state(typeof document === 'undefined' || document.visibilityState === 'visible');
$effect(() => {
  if (typeof window === 'undefined') return;
  const on = (activity: WindowActivity) => () => {
    attended = nextAttended(attended, activity, activity === 'shown' && document.hasFocus());
  };
  const focus = on('focus');
  const blur = on('blur');
  const use = on('use');
  const hidden = on('hidden');
  const shown = on('shown');
  const visibility = () => (document.visibilityState === 'hidden' ? hidden() : shown());
  window.addEventListener('focus', focus);
  window.addEventListener('blur', blur);
  window.addEventListener('pointerdown', use, true);
  window.addEventListener('keydown', use, true);
  document.addEventListener('visibilitychange', visibility);
  return () => {
    window.removeEventListener('focus', focus);
    window.removeEventListener('blur', blur);
    window.removeEventListener('pointerdown', use, true);
    window.removeEventListener('keydown', use, true);
    document.removeEventListener('visibilitychange', visibility);
  };
});
$effect(() => {
  const id = openSessionId;
  if (!id || !openTurnEnd || !attended) return;
  untrack(() => {
    const session = store.session(id);
    if (session) store.markSessionSeen(session);
  });
});
</script>

<div class="hl-view">
  <section class="hz-layout" class:rail-collapsed={collapsed} style={`height:100%;--rail-width:${railWidth}px`} aria-label="Workspace">
    <div class="ws-rail hz-rail">
      {#if collapsed}
        <div class="hz-strip">
          <CollapseToggle variant="strip" side="left" collapsed label="repos and folders panel" title="Workspaces"
            onToggle={setCollapsed} />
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
    <!-- The local workspace stays mounted under a shared conversation, so moving to a shared session and back keeps
         each place (the local view's tabs, scroll and drafts included). -->
    <div class="hz-pane" hidden={sharedView.active}>
      {#if scope}
        {#key scope.id}
          <ScopePage />
        {/key}
      {:else}
        <div class="hl-empty">
          <Card variant="empty">
            <h2>Add a repo or a folder</h2>
            <p>Sessions run inside a repo or folder you add on the left. For a session that belongs to no repo or folder, use <strong>New session</strong>: it runs in the app's own private folder, never as a workspace of its own, and shows under <strong>No workspace</strong>.</p>
            <div class="hl-keys">
              <Chip><Icon name="plus" size={12} />Add a repo or folder</Chip>
              <Chip><Icon name="plus" size={12} />New session</Chip>
            </div>
          </Card>
        </div>
      {/if}
    </div>
    <div class="hz-pane" hidden={!sharedView.active}>
      <SharedChat />
    </div>
  </section>
</div>

<style>
  /* The main column of the workspace grid (rail, divider, pane; stacked under the rail in a narrow window). */
  .hz-pane { grid-column: 3; grid-row: 1; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); min-width: 0; min-height: 0; }
  .hz-pane[hidden] { display: none; }
  @media (max-width: 1100px) {
    .hz-pane { grid-column: 1; grid-row: 2; }
  }
</style>
