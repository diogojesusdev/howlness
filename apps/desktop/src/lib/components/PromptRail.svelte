<script lang="ts">
/**
 * Marks that jump to your own prompts. One tick per prompt, laid over the chat's
 * right edge: a slot per prompt spreads them evenly down the rail, so the order
 * reads as the thread's order without measuring the messages. The rail never
 * takes a column — it overlays the gutter the scrollbar leaves behind.
 */
let { marks, active, onJump }: {
  marks: Array<{ id: string; label: string }>;
  active: number;
  onJump: (id: string) => void;
} = $props();
</script>

<div class="ws-prompt-rail" role="group" aria-label="Jump to a prompt">
  {#each marks as mark, index (mark.id)}
    <span class="ws-prompt-slot">
      <button type="button" class="ws-prompt-mark" class:on={index === active}
        aria-current={index === active ? 'true' : undefined}
        aria-label={`Prompt ${index + 1} of ${marks.length}: ${mark.label}`}
        onclick={() => onJump(mark.id)}>
        <span class="ws-prompt-tip" aria-hidden="true">{mark.label}</span>
      </button>
    </span>
  {/each}
</div>
