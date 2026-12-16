<script lang="ts">
/**
 * The state mark of a session, as the rail and the cards beside it draw it: a green
 * dot while it works, a red one when it failed, a check once its last turn finished,
 * and the mark of what it waits for: the amber question mark for a question, the red
 * permissions shield for a tool approval (`approval`). A session that waits on either
 * is still `running` to the engine (its turn is open), which is why the caller passes
 * `launchedState`'s `needs`. The check can be left out (`check={false}`): the rail
 * reads a finished session from its own row, and a column of ticks there is noise.
 */
import Icon from './Icon.svelte';
import { pulseDelay } from '../pulse';

let {
  state = '',
  unread = false,
  seed = '',
  title,
  approval = false,
  check = true,
}: {
  /** `needs` \| `running` \| `failed` \| `done`, or empty for no mark (a session that never ran). */
  state?: string;
  /** The last turn finished while the user was not reading it: `done` shows a "new" dot instead of the check. */
  unread?: boolean;
  /** The session id, so its running pulse is on its own beat instead of the whole rail's. */
  seed?: string;
  /** Tooltip; defaults to what the mark means. */
  title?: string;
  /** What a `needs` session waits for is a tool approval, not a question: the shield instead of the question mark. */
  approval?: boolean;
  /** Draw the check of a finished session (default). Off leaves the slot empty; an unread finish still shows its dot. */
  check?: boolean;
} = $props();

const label = $derived(title ?? (state === 'needs' ? (approval ? 'Waiting for you to allow a tool' : 'Waiting for your answer')
  : unread && state === 'done' ? 'Finished — you have not read it yet'
  : state === 'done' ? 'Finished' : null));

const delay = $derived(seed ? `--run-delay: ${pulseDelay(seed)}` : undefined);
</script>

{#if state === 'needs'}
  <span class="state-q" class:approval role="img" aria-label={label} title={label}><Icon name={approval ? 'shield-alert' : 'circle-help'} size={12} stroke={2.1} /></span>
{:else if unread && state === 'done'}
  <span class="state-unread" role="img" aria-label={label} title={label}></span>
{:else if state === 'done' && !check}
  <!-- Finished and nothing to add: the caller keeps the mark's slot so the rows stay lined up. -->
{:else}
  <span class={`ws-status ${state}`} style={delay} title={label ?? undefined}></span>
{/if}

<style>
  /* A question is the app's amber "asks you" tone; a permission request is the red of its approval card. */
  .state-q { flex: none; display: inline-flex; align-items: center; justify-content: center; color: var(--warn); }
  .state-q.approval { color: var(--error); }
  /* A quiet accent dot with a ring: there is a finished turn the user has not read yet. */
  .state-unread { flex: none; width: 10px; height: 10px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 45%, transparent); }
</style>
