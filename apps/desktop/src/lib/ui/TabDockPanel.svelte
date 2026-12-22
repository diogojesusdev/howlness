<script lang="ts">
/**
 * The one panel of a SideDock that switches between views as tabs (OpenSpec progress, Session artifacts, …): one
 * header, one body at a time.
 *
 *  - Open with several tabs the header is the tab row (`role="tablist"`, each `Tab` a `role="tab"`), with the active
 *    tab's actions and the collapse arrow at its right. With a single tab there is no tab row to show off: the header is
 *    a normal panel header (icon, the name as the collapse title, `badge`, actions, arrow).
 *  - Collapsed it is one full-length strip named after the active tab; `edge` is what it shows beside that name (a count
 *    of what needs the user, a "new" dot). The whole strip expands the panel.
 *  - Every tab's body stays mounted, and the inactive ones are `hidden`, so switching tabs does not refetch a view or
 *    lose its scroll and reader state.
 *
 * Lives in the SideDock and reports its open state there (`dock.svelte.ts`), which is how the column decides its width
 * and whether it shows a panel or a strip.
 */
import { onDestroy, type Snippet } from 'svelte';
import type { IconName } from '../icons';
import Icon from '../components/Icon.svelte';
import Chip from './Chip.svelte';
import CollapseToggle from './CollapseToggle.svelte';
import Tab from './Tab.svelte';
import { clearDockPanel, dockAnyOpen, dockGroup, setDockOpen } from './dock.svelte';

let {
  id,
  tabs,
  active,
  onPick,
  open,
  onToggle,
  label,
  ariaLabel,
  edge,
  body,
}: {
  /** Unique within the dock. */
  id: string;
  /** The tabs, in order of appearance. */
  tabs: {
    id: string;
    /** Visible name: "OpenSpec Overview". */
    title: string;
    icon?: IconName;
    /** Something to look at, shown beside the name: a count of what needs the user, of what is new. */
    badge?: { text: string; title: string; tone?: string };
    /** Header actions of this tab, shown at the right while it is active. */
    actions?: Snippet;
  }[];
  /** The id of the tab whose body is showing. */
  active: string;
  onPick: (id: string) => void;
  open: boolean;
  onToggle: (open: boolean) => void;
  /** Name for the collapse tooltips: "side panel". Defaults to the active tab's own. */
  label?: string;
  ariaLabel?: string;
  /** What the collapsed strip shows beside the name: a count, a dot. */
  edge?: Snippet;
  /** The body of each tab, called once per tab id: the panel shows one and hides the rest. */
  body: Snippet<[string]>;
} = $props();

const group = dockGroup();
$effect(() => {
  setDockOpen(group, id, open);
});
onDestroy(() => {
  clearDockPanel(group, id);
});

const anyOpen = $derived(dockAnyOpen(group));
const tabbed = $derived(tabs.length > 1);
const current = $derived(tabs.find((tab) => tab.id === active) ?? tabs[0] ?? null);
const toggleLabel = $derived(tabbed ? label ?? 'side panel' : `${(current?.title ?? '').toLowerCase()} panel`);

/** Arrow keys move between the tabs of the row, as every tab set does. */
function keydown(event: KeyboardEvent): void {
  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
  if (!keys.includes(event.key)) return;
  const row = (event.currentTarget as HTMLElement).closest('[role="tablist"]');
  if (!row) return;
  const index = tabs.findIndex((tab) => tab.id === current?.id);
  const count = tabs.length;
  const next = event.key === 'Home' ? 0
    : event.key === 'End' ? count - 1
      : event.key === 'ArrowRight' ? (index + 1 + count) % count
        : (index - 1 + count) % count;
  const target = tabs[next];
  if (!target) return;
  event.preventDefault();
  onPick(target.id);
  row.querySelector<HTMLElement>(`[data-tab="${target.id}"]`)?.focus();
}
</script>

{#if current}
  {#if open}
    <section class="tp tp-open" aria-label={ariaLabel ?? current.title}>
      <header class="tp-head" class:tp-head-tabbed={tabbed}>
        {#if tabbed}
          <div class="tp-tabs" role="tablist" aria-label={ariaLabel ?? 'Panel views'}>
            {#each tabs as tab (tab.id)}
              <Tab variant="panel" class="tp-tab" role="tab" id={`${id}-tab-${tab.id}`} data-tab={tab.id}
                aria-selected={tab.id === current.id} aria-controls={`${id}-pane-${tab.id}`}
                tabindex={tab.id === current.id ? 0 : -1} selected={tab.id === current.id} onclick={() => onPick(tab.id)}
                onkeydown={keydown} title={tab.title}>
                {#if tab.icon}<Icon name={tab.icon} size={13} />{/if}
                <span class="tp-tab-title">{tab.title}</span>
                {#if tab.badge}<Chip variant="count" tone={tab.badge.tone} title={tab.badge.title}>{tab.badge.text}</Chip>{/if}
              </Tab>
            {/each}
          </div>
        {:else}
          {#if current.icon}<Icon name={current.icon} size={14} />{/if}
          <h3 class="tp-title"><CollapseToggle variant="title" side="right" collapsed={false} label={toggleLabel} title={current.title} onToggle={(next) => onToggle(!next)} /></h3>
          {#if current.badge}<Chip variant="count" tone={current.badge.tone} title={current.badge.title}>{current.badge.text}</Chip>{/if}
        {/if}
        <span class="tp-grow"></span>
        {@render current.actions?.()}
        <CollapseToggle quiet side="right" collapsed={false} label={toggleLabel} onToggle={(next) => onToggle(!next)} />
      </header>
      <div class="tp-body">
        {#each tabs as tab (tab.id)}
          <div class="tp-pane" id={`${id}-pane-${tab.id}`} role={tabbed ? 'tabpanel' : undefined}
            aria-labelledby={tabbed ? `${id}-tab-${tab.id}` : undefined} hidden={tab.id !== current.id}>
            {@render body(tab.id)}
          </div>
        {/each}
      </div>
    </section>
  {:else}
    <section class="tp tp-closed" class:tp-strip={!anyOpen} aria-label={ariaLabel ?? current.title}>
      <CollapseToggle variant={anyOpen ? 'row' : 'strip'} side="right" collapsed label={toggleLabel} title={current.title} onToggle={(next) => onToggle(!next)}>
        {@render edge?.()}
      </CollapseToggle>
    </section>
  {/if}
{/if}

<style>
  .tp { display: flex; flex-direction: column; min-width: 0; min-height: 0; border-top: 1px solid var(--border); }
  /* The open panel takes the column; collapsed it keeps to its strip. */
  .tp-open { flex: 1 1 0; }
  .tp-closed { flex: none; }
  .tp-closed.tp-strip { flex: 1 1 0; }
  .tp-head { flex: none; display: flex; align-items: center; gap: 7px; padding: 6px 8px; border-bottom: 1px solid var(--border); color: var(--muted); }
  /* The tab row brings its own frame, so the header only gives it room. */
  .tp-head-tabbed { padding: 4px 4px; gap: 4px; }
  /* The header keeps one row whatever the panel’s width: everything in it holds its size (`> *`) except the tabs,
     which share what is left; the current tab holds its whole name and the inactive ones cut with an ellipsis (the
     full name is the tab’s tooltip). The tighter gaps keep all three names whole in the default 400px panel. */
  .tp-head > * { flex: none; }
  .tp-tabs { flex: 0 1 auto; display: flex; gap: 1px; min-width: 0; padding: 1px; border: 1px solid var(--border-strong); background: color-mix(in srgb, var(--black) 18%, transparent); }
  .tp-tabs :global(.os-tab) { flex: 0 1 auto; min-width: 0; gap: 3px; padding: 2px 4px; font-size: var(--type-hint); }
  .tp-tabs :global(.os-tab[aria-selected="true"]) { flex-shrink: 0; }
  .tp-tab-title { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tp-title { margin: 0; min-width: 0; font: 600 var(--type-hint) var(--sans); color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tp-grow { flex: 1; }
  .tp-body { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; }
  .tp-pane { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; overflow: auto; }
  .tp-pane[hidden] { display: none; }
</style>
