<script lang="ts">
  import { parseTasks, type RichBlock } from '../../rich';
  import type { IconName } from '../../icons';
  import Icon from '../Icon.svelte';
  import type { ReplyTail } from '../../replyTime';
  import RichTime from './RichTime.svelte';

  let { block, tail = null }: { block: RichBlock; tail?: ReplyTail | null } = $props();

  const groups = $derived(parseTasks(block.body));
  const items = $derived(groups.flatMap((group) => group.items));
  const done = $derived(items.filter((item) => item.state === 'done').length);
  const pct = $derived(items.length ? Math.round((done / items.length) * 100) : 0);

  const glyph: Record<string, IconName> = { done: 'check', doing: 'play', blocked: 'circle-alert', open: 'circle-dot' };
</script>

<div class="rich">
  <div class="rich-head">
    <span class="rich-title">{block.meta.title ?? 'Tasks'}</span>
    <span class="rich-count">{done}/{items.length}</span>
    <span class="rich-progress"><i style={`width:${pct}%`}></i></span>
    <RichTime {tail} />
  </div>
  <div class="rich-list">
    {#each groups as group (group.name)}
      {#if group.name}<div class="rich-group">{group.name}</div>{/if}
      {#each group.items as item (item.id + item.title)}
        <div class="rich-task {item.state}">
          <span class="rich-glyph {item.state}" aria-hidden="true"><Icon name={glyph[item.state] ?? 'circle-dot'} size={13} /></span>
          {#if item.id}<span class="rich-id">{item.id}</span>{/if}
          <span class="rich-task-title">{item.title}</span>
          {#if item.details.length > 0}
            <details class="rich-task-detail">
              <summary>{item.details.length} note{item.details.length === 1 ? '' : 's'}</summary>
              {#each item.details as detail (detail)}<p>{detail}</p>{/each}
            </details>
          {/if}
        </div>
      {/each}
    {/each}
  </div>
</div>
