<script lang="ts">
/**
 * The state mark of a session, as the rail and the cards beside it draw it: a green
 * dot while it works, a red one when it failed, a check once its last turn finished,
 * and a question mark while it waits for the user. A session that waits on a question
 * is still `running` to the engine (its turn is open), which is why the caller passes
 * `launchedState`'s `needs`.
 */
import Icon from './Icon.svelte';

let {
  state = '',
  title,
}: {
  /** `needs` \| `running` \| `failed` \| `done`, or empty for no mark (a session that never ran). */
  state?: string;
  /** Tooltip; defaults to what the mark means. */
  title?: string;
} = $props();

const label = $derived(title ?? (state === 'needs' ? 'Waiting for your answer' : state === 'done' ? 'Finished' : null));
</script>

{#if state === 'needs'}
  <span class="state-q" role="img" aria-label={label} title={label}><Icon name="circle-help" size={12} stroke={2.1} /></span>
{:else}
  <span class={`ws-status ${state}`} title={label ?? undefined}></span>
{/if}

<style>
  .state-q { flex: none; display: inline-flex; align-items: center; justify-content: center; color: var(--warn); }
</style>
