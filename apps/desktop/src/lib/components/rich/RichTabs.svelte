<script lang="ts">
  import { parseTabs, type RichBlock } from '../../rich';
  import Icon from '../Icon.svelte';
  import Markdown from '../Markdown.svelte';
  import type { ReplyTail } from '../../replyTime';
  import RichTime from './RichTime.svelte';

  let { block, tail = null, agentLinks = false }: { block: RichBlock; tail?: ReplyTail | null; agentLinks?: boolean } = $props();

  const tabs = $derived(parseTabs(block.body));
  let active = $state(0);
  const current = $derived(tabs[Math.min(active, Math.max(0, tabs.length - 1))] ?? null);
</script>

<div class="rich">
  <div class="rich-tablist" role="tablist">
    {#each tabs as tab, index (tab.title + index)}
      <button type="button" role="tab" aria-selected={index === active} class="rich-tab" class:on={index === active}
        onclick={() => (active = index)}>
        <Icon name="file-text" size={12} />{tab.title}
      </button>
    {/each}
    <RichTime {tail} />
  </div>
  {#if current}
    <div class="rich-body"><Markdown text={current.body} {agentLinks} /></div>
  {/if}
</div>
