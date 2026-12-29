<script lang="ts">
  import type { ChangeReport } from '@howlness/protocol';
  import { inlineSegments } from '../../rich';
  import type { ReplyTail } from '../../replyTime';
  import Markdown from '../Markdown.svelte';
  import RichCode from './RichCode.svelte';
  import RichDetails from './RichDetails.svelte';
  import RichDiff from './RichDiff.svelte';
  import RichStatus from './RichStatus.svelte';
  import RichTabs from './RichTabs.svelte';
  import RichApproach from './RichApproach.svelte';
  import RichTasks from './RichTasks.svelte';

  let { text = '', snapshots = [], sessionId = null, tail = null, agentLinks = false }: { snapshots?: ChangeReport[]; text?: string; sessionId?: string | null; tail?: ReplyTail | null; agentLinks?: boolean } = $props();
  const segments = $derived(inlineSegments(text));
</script>

{#each segments as segment, index (index)}
  {@const last = index === segments.length - 1}
  {#if segment.type === 'text'}
    <Markdown text={segment.text} tail={last ? tail : null} history {agentLinks} />
  {:else if segment.block.kind === 'code'}
    <RichCode block={segment.block} {sessionId} tail={last ? tail : null} />
  {:else if segment.block.kind === 'tasks'}
    <RichTasks block={segment.block} tail={last ? tail : null} />
  {:else if segment.block.kind === 'details'}
    <RichDetails block={segment.block} tail={last ? tail : null} {agentLinks} />
  {:else if segment.block.kind === 'diff'}
    <RichDiff block={segment.block} tail={last ? tail : null} />
  {:else if segment.block.kind === 'tabs'}
    <RichTabs block={segment.block} tail={last ? tail : null} {agentLinks} />
  {:else if segment.block.kind === 'approach'}
    <RichApproach block={segment.block} tail={last ? tail : null} />
  {:else if segment.block.kind === 'status'}
    <RichStatus {snapshots} block={segment.block} {sessionId} tail={last ? tail : null} />
  {/if}
{/each}
