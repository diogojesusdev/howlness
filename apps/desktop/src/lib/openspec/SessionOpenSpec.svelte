<script lang="ts">
import type { SessionSummary } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import { liveState, orchestratorWaiting } from './openspec.svelte';

/**
 * The OpenSpec line of a tagged session's chat header. A change's
 * orchestrator shows which stage sessions it waits for ("Orchestrating
 * harden-auth · waiting for Review"), each a link; a stage session shows its
 * change and stage, and the orchestrator that started it.
 */
let { session }: { session: SessionSummary } = $props();

const tag = $derived(session.openspec ?? null);
const isOrchestrator = $derived(!!tag && !tag.stage && session.kind === 'orchestrator');
const waiting = $derived(isOrchestrator ? orchestratorWaiting(session) : []);
/** Other stage sessions of the change at work, which the orchestrator did not start. */
const others = $derived(isOrchestrator && tag
  ? (store.app?.sessions ?? []).filter((item) => item.scopeId === session.scopeId && item.openspec?.change === tag.change && item.openspec.stage
    && item.launchedBy !== session.id && liveState(item))
  : []);
const launcher = $derived(!isOrchestrator && session.launchedBy ? store.session(session.launchedBy) : null);

const open = (id: string) => void store.openSession(session.scopeId, id);
const label = (item: SessionSummary) => `${item.openspec?.stage ?? item.title}${liveState(item) === 'needs' ? ' (needs you)' : ''}`;
</script>

{#if tag}
  <div class="os-chat-line" role="status" aria-label="OpenSpec">
    <Icon name={isOrchestrator ? 'workflow' : 'layers'} size={12} />
    {#if isOrchestrator}
      <span>Orchestrating <strong>{tag.change}</strong></span>
      {#if waiting.length}
        <span class="os-chat-sep">·</span><span class="os-chat-wait">waiting for</span>
        {#each waiting as item, index (item.id)}
          <button type="button" class="os-link" title={`Open ${item.title}`} onclick={() => open(item.id)}>
            <span class={`ws-status ${liveState(item)}`}></span>{label(item)}</button>{index < waiting.length - 1 ? ',' : ''}
        {/each}
      {:else}
        <span class="os-chat-sep">·</span><span class="ws-faint">no stage it started is running</span>
      {/if}
      {#if others.length}
        <span class="os-chat-sep">·</span><span class="ws-faint">also running:</span>
        {#each others as item (item.id)}
          <button type="button" class="os-link" title={`Open ${item.title}`} onclick={() => open(item.id)}>{label(item)}</button>
        {/each}
      {/if}
    {:else}
      <span>OpenSpec <strong>{tag.change}</strong>{#if tag.stage} · {tag.stage}{/if}</span>
      {#if launcher}
        <span class="os-chat-sep">·</span>
        <button type="button" class="os-link" title={`Open ${launcher.title}`} onclick={() => open(launcher.id)}>
          started by {launcher.kind === 'orchestrator' ? 'the orchestrator' : launcher.title}</button>
      {/if}
    {/if}
  </div>
{/if}
