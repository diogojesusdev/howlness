<script lang="ts">
  import { replyTime } from '../../replyTime';

  /** The generation time at the right end of a rich block's header: no new row, quiet at rest. */
  let { durationMs = null }: { durationMs?: number | null } = $props();
  const time = $derived(replyTime(durationMs));
</script>

{#if time}<span class="hl-reply-time rich-time" data-tip={time.tip}>{time.text}</span>{/if}
