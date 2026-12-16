<script lang="ts">
/**
 * What a session's sub-agents are doing, on the row of the session that spawned them: a fork and a count, pulsing while
 * they work, amber and still when one waits for the user. It shows nothing once they are all done, so a row at rest is
 * quiet; the cards in the session's thread hold each sub-agent (task, state, answer, Open). The row's own click opens
 * the session, so this is a mark, not a control. `activity` comes from `subagentActivityBySpawner`.
 */
import type { SubagentActivity } from '../orchestration';
import Icon from './Icon.svelte';

let { activity }: { activity?: SubagentActivity | null } = $props();

const total = $derived(activity ? activity.running + activity.needs : 0);
const plural = (count: number) => `${count} sub-agent${count === 1 ? '' : 's'}`;
const tip = $derived.by(() => {
  if (!activity) return '';
  const parts: string[] = [];
  if (activity.running > 0) parts.push(`${plural(activity.running)} working`);
  if (activity.needs > 0) parts.push(`${plural(activity.needs)} waiting for you`);
  return parts.join(', ');
});
</script>

{#if activity && total > 0}
  <span class="ws-sa-badge ws-sa-mark" class:needs={activity.needs > 0} role="img" aria-label={tip} data-tip={tip}>
    <Icon name="git-fork" size={10} />{total}
  </span>
{/if}
