<script lang="ts">
import type { SessionSummary } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import { drivenBy, leadRole, leadTitle } from '../orchestration';
import { liveState } from './openspec.svelte';
import { stripSubjectOwners } from './repoGroups';

/**
 * The OpenSpec line of a tagged session's chat header. A change's
 * Change Master shows the other stage sessions of its change at work (what
 * it waits for is in the generic launched list under it,
 * LaunchedSessions.svelte); a stage session shows its change (the title row carries the stage), and
 * the lead that started it.
 */
let { session }: { session: SessionSummary } = $props();

const tag = $derived(session.openspec ?? null);
const isMaster = $derived(!!tag && leadRole(session) === 'change master');
/** Other stage sessions of the change at work, which the Change Master did not start or message. */
const others = $derived(isMaster && tag
  ? (store.app?.sessions ?? []).filter((item) => item.scopeId === session.scopeId && item.openspec?.change === tag.change && item.openspec.stage
    && !drivenBy(item, session.id) && liveState(item))
  : []);
const launcher = $derived(!isMaster && session.launchedBy ? store.session(session.launchedBy) : null);

const open = (id: string) => void store.openSession(session.scopeId, id);
const label = (item: SessionSummary) => `${item.openspec?.stage ?? item.title}${item.openspec?.subject ? ` · ${stripSubjectOwners(item.openspec.subject)}` : ''}${liveState(item) === 'needs' ? ' (needs you)' : ''}`;
const leadName = (item: SessionSummary) => { const role = leadRole(item); return role ? leadTitle(role) : item.title; };
</script>

{#if tag && (!isMaster || others.length)}
  <div class="os-chat-line" role="status" aria-label="OpenSpec">
    <Icon name={isMaster ? 'target' : 'layers'} size={12} />
    {#if isMaster}
      <span class="ws-faint">also running:</span>
      {#each others as item (item.id)}
        <button type="button" class="os-link" title={`Open ${item.title}`} onclick={() => open(item.id)}>{label(item)}</button>
      {/each}
    {:else}
      <span>OpenSpec <strong>{tag.change}</strong></span>
      {#if launcher}
        <span class="os-chat-sep">·</span>
        <button type="button" class="os-link" title={`Open ${launcher.title}`} onclick={() => open(launcher.id)}>
          started by {leadRole(launcher) ? `the ${leadName(launcher)}` : launcher.title}</button>
      {/if}
    {/if}
  </div>
{/if}
