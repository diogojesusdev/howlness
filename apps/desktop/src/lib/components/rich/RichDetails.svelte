<script lang="ts">
  import type { RichBlock } from '../../rich';
  import Icon from '../Icon.svelte';
  import Markdown from '../Markdown.svelte';
  import type { ReplyTail } from '../../replyTime';
  import RichTime from './RichTime.svelte';

  let { block, tail = null, agentLinks = false }: { block: RichBlock; tail?: ReplyTail | null; agentLinks?: boolean } = $props();
  let open = $state(block.meta.open === 'true');
</script>

<details class="rich rich-details" bind:open>
  <summary class="rich-head">
    <span class="rich-title">{block.meta.title ?? 'Details'}</span>
    <span class="rich-caret" aria-hidden="true"><Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} /></span>
    <RichTime {tail} />
  </summary>
  <div class="rich-body"><Markdown text={block.body} {agentLinks} /></div>
</details>
