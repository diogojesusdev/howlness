<script lang="ts">
  import { replyTime, type ReplyTail } from '../../replyTime';

  /** The reply's time at the right end of a rich block's header: no new row, quiet at rest. */
  let { tail = null }: { tail?: ReplyTail | null } = $props();
  const time = $derived(replyTime(tail?.ms, tail?.wholeTurn ?? false));
</script>

{#if time}<span class="hl-reply-time rich-time" data-tip={time.tip}>{time.text}</span>{/if}
