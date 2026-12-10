<script lang="ts">
  import { parseRefs, type RefItem } from '../../internalLinks';
  import { openInternal } from '../../openInternal';
  import { store } from '../../store.svelte';
  import Icon from '../Icon.svelte';
  import type { RichBlock } from '../../rich';

  let { block }: { block: RichBlock } = $props();
  const items = $derived(parseRefs(block.body));

  function hint(item: RefItem): string {
    const target = item.target;
    if (target.kind === 'file') return `${target.path}${target.from ? `:${target.from}${target.to ? `-${target.to}` : ''}` : ''}`;
    if (target.kind === 'session') return store.session(target.id)?.title ?? 'session';
    return `change ${target.id}`;
  }
</script>

<div class="rich">
  {#if block.meta.title}<div class="rich-head"><span class="rich-title">{block.meta.title}</span></div>{/if}
  <div class="rich-refs">
    {#each items as item, index (index)}
      <button type="button" class="ws-btn-small" title={hint(item)} onclick={() => openInternal(item.target)}>
        <Icon name={item.target.kind === 'file' ? 'file-code' : item.target.kind === 'session' ? 'bot' : 'workflow'} size={12} />
        {item.label}
      </button>
    {/each}
  </div>
</div>

<style>
  .rich-refs { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px; }
</style>
