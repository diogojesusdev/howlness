<script lang="ts">
import type { SessionSummary } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import { drivenBy } from '../orchestration';
import { liveState } from './openspec.svelte';

/**
 * The OpenSpec line of a tagged session's chat header. A change's
 * orchestrator shows the change it coordinates and the other stage sessions
 * at work (what it waits for is in the generic launched list under it,
 * LaunchedSessions.svelte); a stage session shows its change and stage, and
 * the orchestrator that started it.
 */
let { session }: { session: SessionSummary } = $props();

const tag = $derived(session.openspec ?? null);
const isOrchestrator = $derived(!!tag && !tag.stage && session.kind === 'orchestrator');
/** Other stage sessions of the change at work, which the orchestrator did not start or message. */
const others = $derived(isOrchestrator && tag
  ? (store.app?.sessions ?? []).filter((item) => item.scopeId === session.scopeId && item.openspec?.change === tag.change && item.openspec.stage
    && !drivenBy(item, session.id) && liveState(item))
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
