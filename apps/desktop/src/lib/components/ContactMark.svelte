<script lang="ts">
import type { SessionSummary } from '@howlness/protocol';
import { contactTitle } from '../orchestration';
import { store } from '../store.svelte';

/**
 * A small pulsing magenta ring on a session that is in active communication with the orchestrator or change master
 * that started it (the lead waits on it, a question is open between them, or a message is still unread). It is a
 * different colour and shape from the blue "launched by" marks, and it takes no space of its own in the row's layout
 * beyond the ring, so it never reorders the list. The engine decides (`session.contact`); this only draws it.
 */
let { session }: { session: SessionSummary } = $props();
const title = $derived(contactTitle(session, store.app?.sessions ?? []));
</script>

{#if title}
  <span class="ct-mark" class:failed={session.contact?.reason === 'failed'} role="img" aria-label={title} {title}></span>
{/if}

<style>
  .ct-mark { flex: none; display: inline-block; box-sizing: border-box; width: 9px; height: 9px; border-radius: 50%; border: 2px solid #d46bd0;
    background: rgba(212, 107, 208, 0.25); animation: ct-pulse 1.6s ease-in-out infinite; }
  .ct-mark.failed { border-color: var(--error); background: rgba(224, 108, 117, 0.25); animation: none; }
  @keyframes ct-pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(212, 107, 208, 0.55); } 60% { box-shadow: 0 0 0 5px transparent; } }
  @media (prefers-reduced-motion: reduce) { :global(:root:not([data-animations='on'])) .ct-mark { animation: none; } }
</style>
