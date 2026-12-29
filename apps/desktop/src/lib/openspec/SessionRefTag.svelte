<script lang="ts">
/**
 * The coloured tag of a session named by `sessionRefName`: the stage in its own colours, or "Change Master" in the
 * lead's, the same chips the rail and the Master's launched rows draw. Draws nothing for an ordinary session.
 */
import { stageChipClass } from './stageStyle';
import type { SessionRefName } from './sessionRef';

let { name }: { name: Pick<SessionRefName, 'tag' | 'kind'> } = $props();
</script>

{#if name.kind === 'stage'}
  <span class={`ws-stage-tag sr-tag ${stageChipClass(name.tag)}`}>{name.tag}</span>
{:else if name.kind === 'master'}
  <span class="ws-stage-tag ws-lead-tag master sr-tag">{name.tag}</span>
{/if}

<style>
  /* The chip is a little shorter than the rail's so it sits on a one-line row and in running text. */
  .sr-tag { padding: 0 4px; line-height: 14px; font-size: var(--type-micro); }
</style>
