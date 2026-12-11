<script lang="ts">
  import { parseRich } from '../../rich';
  import Markdown from '../Markdown.svelte';
  import RichCode from './RichCode.svelte';
  import RichDetails from './RichDetails.svelte';
  import RichDiff from './RichDiff.svelte';
  import RichRefs from './RichRefs.svelte';
  import RichStatus from './RichStatus.svelte';
  import RichTabs from './RichTabs.svelte';
  import RichTasks from './RichTasks.svelte';

  let { text = '', sessionId = null }: { text?: string; sessionId?: string | null } = $props();
  const segments = $derived(parseRich(text));
</script>

{#each segments as segment, index (index)}
  {#if segment.type === 'text'}
    <Markdown text={segment.text} />
  {:else if segment.block.kind === 'code'}
    <RichCode block={segment.block} {sessionId} />
  {:else if segment.block.kind === 'tasks'}
    <RichTasks block={segment.block} />
  {:else if segment.block.kind === 'details'}
    <RichDetails block={segment.block} />
  {:else if segment.block.kind === 'diff'}
    <RichDiff block={segment.block} />
  {:else if segment.block.kind === 'refs'}
    <RichRefs block={segment.block} />
  {:else if segment.block.kind === 'tabs'}
    <RichTabs block={segment.block} />
  {:else if segment.block.kind === 'status'}
    <RichStatus block={segment.block} {sessionId} />
  {/if}
{/each}
