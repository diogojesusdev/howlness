<script lang="ts">
import type { TaskList } from '@howlness/protocol';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';

/**
 * tasks.md as a checklist, grouped by heading. With `onToggle` each box ticks
 * or unticks its line (the engine refuses when tasks.md changed since: etag).
 * `collapsible` makes it the "Tasks: x/y" card of the side panel: closed until
 * clicked, and then only the tasks that are still missing.
 */
let { list, onToggle, collapsible = false }: { list: TaskList; onToggle?: (line: number, done: boolean) => Promise<void>; collapsible?: boolean } = $props();

let busyLine = $state<number | null>(null);
let open = $state(false);

const missing = $derived(list.items.filter((item) => !item.done).length);
const shown = $derived(collapsible ? list.items.filter((item) => !item.done) : list.items);

const groups = $derived.by(() => {
  const out: Array<{ section: string; items: TaskList['items'] }> = [];
  for (const item of shown) {
    const last = out[out.length - 1];
    if (last && last.section === item.section) last.items.push(item);
    else out.push({ section: item.section, items: [item] });
  }
  return out;
});
const pct = $derived(list.total ? Math.round((list.done / list.total) * 100) : 0);

async function toggle(line: number, done: boolean) {
  if (!onToggle || busyLine !== null) return;
  busyLine = line;
  try {
    await onToggle(line, done);
  } finally {
    busyLine = null;
  }
}
</script>

<div class="os-tasks" class:card={collapsible}>
  {#if collapsible}
    <button type="button" class="os-tasks-head os-tasks-toggle" aria-expanded={open && missing > 0} disabled={missing === 0}
      title={missing === 0 ? 'All tasks are done' : open ? 'Hide the missing tasks' : `Show the ${missing} missing task${missing === 1 ? '' : 's'}`}
      onclick={() => (open = !open)}>
      <Icon name={open && missing > 0 ? 'chevron-down' : 'chevron-right'} size={12} />
      <span class="os-tasks-title">Tasks:</span>
      <span class="os-tasks-count" aria-label={`${list.done} of ${list.total} tasks done`}>{list.done}/{list.total}</span>
      <span class="os-progress" aria-hidden="true"><i style={`width:${pct}%`}></i></span>
    </button>
  {:else}
    <div class="os-tasks-head">
      <span class="os-tasks-title">Tasks</span>
      <span class="os-tasks-count" aria-label={`${list.done} of ${list.total} tasks done`}>{list.done}/{list.total}</span>
      <span class="os-progress" aria-hidden="true"><i style={`width:${pct}%`}></i></span>
    </div>
  {/if}
  {#if !collapsible && list.items.length === 0}
    <p class="ws-faint small">No checkboxes in tasks.md yet.</p>
  {/if}
  {#if !collapsible || (open && missing > 0)}
  {#each groups as group, groupIndex (`${groupIndex}:${group.section}`)}
    {#if group.section}<div class="os-tasks-section">{group.section}</div>{/if}
    <ul class="os-task-list">
      {#each group.items as item (item.line)}
        <li class="os-task" class:done={item.done} style={`--depth:${item.depth}`} title={`tasks.md line ${item.line}`}>
          {#if onToggle}
            <button type="button" class="os-task-box tickable" role="checkbox" aria-checked={item.done} aria-label={item.text}
              disabled={busyLine !== null} onclick={() => void toggle(item.line, !item.done)}>
              {#if busyLine === item.line}<Spinner size={9} />{:else if item.done}<Icon name="check" size={11} stroke={2.5} />{/if}
            </button>
          {:else}
            <span class="os-task-box" role="checkbox" aria-checked={item.done} aria-disabled="true" aria-label={item.text}>
              {#if item.done}<Icon name="check" size={11} stroke={2.5} />{/if}
            </span>
          {/if}
          <span class="os-task-text">{item.text}</span>
        </li>
      {/each}
    </ul>
  {/each}
  {/if}
</div>
