<script lang="ts">
  import { parseRich } from '../../rich';
  import Markdown from '../Markdown.svelte';
  import RichCode from './RichCode.svelte';
  import RichDetails from './RichDetails.svelte';
  import RichDiff from './RichDiff.svelte';
  import RichRefs from './RichRefs.svelte';
  import RichStatus from './RichStatus.svelte';
  import RichTabs from './RichTabs.svelte';
  import RichApproach from './RichApproach.svelte';
  import RichTasks from './RichTasks.svelte';

  let { text = '', sessionId = null, durationMs = null }: { text?: string; sessionId?: string | null; durationMs?: number | null } = $props();
  const segments = $derived(parseRich(text));
</script>

{#each segments as segment, index (index)}
  {@const last = index === segments.length - 1}
  {#if segment.type === 'text'}
    <Markdown text={segment.text} durationMs={last ? durationMs : null} history />
  {:else if segment.block.kind === 'code'}
    <RichCode block={segment.block} {sessionId} durationMs={last ? durationMs : null} />
  {:else if segment.block.kind === 'tasks'}
    <RichTasks block={segment.block} durationMs={last ? durationMs : null} />
  {:else if segment.block.kind === 'details'}
    <RichDetails block={segment.block} durationMs={last ? durationMs : null} />
  {:else if segment.block.kind === 'diff'}
    <RichDiff block={segment.block} durationMs={last ? durationMs : null} />
  {:else if segment.block.kind === 'refs'}
    <RichRefs block={segment.block} durationMs={last ? durationMs : null} />
  {:else if segment.block.kind === 'tabs'}
    <RichTabs block={segment.block} durationMs={last ? durationMs : null} />
  {:else if segment.block.kind === 'approach'}
    <RichApproach block={segment.block} durationMs={last ? durationMs : null} />
  {:else if segment.block.kind === 'status'}
    <RichStatus block={segment.block} {sessionId} durationMs={last ? durationMs : null} />
  {/if}
{/each}
